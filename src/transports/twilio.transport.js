/**
 * TRANSPORT: Twilio
 * Maneja el audio vía Twilio Media Streams.
 * Migrado del handler /atempo-media-stream en index.js.
 */

import twilio from 'twilio';
import { BaseTransport } from './transport.interface.js';
import * as logger from '../shared/logger.js';

export class TwilioTransport extends BaseTransport {

    /**
     * @param {Object} config
     * @param {string} config.phone            - Número a llamar
     * @param {string} config.serverUrl        - URL del servidor (process.env.SERVER_URL)
     * @param {string} config.accountSid
     * @param {string} config.authToken
     * @param {string} config.fromNumber       - Número Twilio emisor
     */
    constructor(config = {}) {
        super();
        this.phone      = config.phone;
        this.serverUrl  = config.serverUrl  || process.env.SERVER_URL;
        this.accountSid = config.accountSid || process.env.TWILIO_ACCOUNT_SID;
        this.authToken  = config.authToken  || process.env.TWILIO_AUTH_TOKEN;
        this.fromNumber = config.fromNumber || process.env.TWILIO_PHONE_NUMBER;

        this.sessionId  = null;
        this.ws         = null;   // WebSocket de Twilio (asignado en attachWebSocket)
        this.streamSid  = null;
        this.callSid    = null;

        // Timers de silencio (detecta cuando el usuario dejó de hablar en Twilio)
        this._silenceTimer           = null;
        this._silenceEnabled         = false;
        this._silenceAutoResumeTimer = null;
        this._silenceThresholdMs     = config.silenceThresholdMs || 1000;

        // Tracking de audio reproducido
        this._markQueue              = [];
        this._latestMediaTimestamp   = 0;
        this._responseStartTimestamp = null;
    }

    // ─────────────────────────────────────────────────────────
    // API PÚBLICA
    // ─────────────────────────────────────────────────────────

    /** Inicia la llamada saliente con Twilio. */
    async start(sessionId) {
        this.sessionId = sessionId;
        if (!this.phone) throw new Error('TwilioTransport: phone es requerido');
        if (!this.serverUrl) throw new Error('TwilioTransport: SERVER_URL no definida');

        const client = twilio(this.accountSid, this.authToken);
        const call = await client.calls.create({
            to:   this.phone,
            from: this.fromNumber,
            url:  `${this.serverUrl}/atempo-incoming?session=${sessionId}`,
            statusCallback:      `${this.serverUrl}/call-status?session=${sessionId}`,
            statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'],
            statusCallbackMethod: 'POST',
            machineDetection:    'Enable',
            machineDetectionTimeout: 5,
            record:              'record-from-answer',
            recordingChannels:   'dual'
        });

        this.callSid = call.sid;
        logger.logAtempo(`Llamada iniciada: ${call.sid}`, sessionId, '📞');
        return call.sid;
    }

    /** Cierra el WebSocket de Twilio y limpia recursos. */
    async stop() {
        this._clearSilenceTimers();
        if (this.ws && this.ws.readyState === 1 /* OPEN */) {
            try { this.ws.close(); } catch { /* ignore */ }
        }
        this.ws = null;
    }

    /** Envía audio (base64 mulaw) al usuario vía Twilio. */
    sendAudio(base64Chunk) {
        if (!this.ws || this.ws.readyState !== 1 || !this.streamSid) return;
        this.ws.send(JSON.stringify({
            event: 'media',
            streamSid: this.streamSid,
            media: { payload: base64Chunk }
        }));
        if (!this._responseStartTimestamp) this._responseStartTimestamp = this._latestMediaTimestamp;
        this.ws.send(JSON.stringify({ event: 'mark', streamSid: this.streamSid, mark: { name: 'responsePart' } }));
        this._markQueue.push('responsePart');
    }

    /**
     * Señales de control.
     * @param {'interrupt'|'interrupt_hard'|'end_call'|'pause_timer'|'resume_timer'} type
     */
    sendControl(type, data = {}) {
        switch (type) {

            case 'interrupt':
                // Limpia el buffer de audio de Twilio (interrupción suave)
                if (this.ws && this.ws.readyState === 1 && this.streamSid) {
                    this.ws.send(JSON.stringify({ event: 'clear', streamSid: this.streamSid }));
                    this._markQueue.length = 0;
                    this._responseStartTimestamp = null;
                }
                break;

            case 'interrupt_hard':
                // Interrupción agresiva: clear + 3s de silencio mulaw para vaciar el buffer de reproducción
                if (this.ws && this.ws.readyState === 1 && this.streamSid) {
                    this.ws.send(JSON.stringify({ event: 'clear', streamSid: this.streamSid }));
                    const silenceBuffer = Buffer.alloc(24000); // 8kHz × 3s
                    silenceBuffer.fill(0xFF); // mulaw silence = 0xFF
                    this.ws.send(JSON.stringify({
                        event: 'media', streamSid: this.streamSid,
                        media: { payload: silenceBuffer.toString('base64') }
                    }));
                    this._markQueue.length = 0;
                    this._responseStartTimestamp = null;
                }
                break;

            case 'end_call':
                this.stop();
                break;

            case 'pause_timer':
                // La IA está hablando — pausar el timer de silencio del usuario
                this._silenceEnabled = false;
                if (this._silenceTimer) { clearTimeout(this._silenceTimer); this._silenceTimer = null; }
                // Auto-reanudar en 3s por si server_vad no detecta speech_started
                if (this._silenceAutoResumeTimer) clearTimeout(this._silenceAutoResumeTimer);
                this._silenceAutoResumeTimer = setTimeout(() => {
                    if (!this._silenceEnabled) {
                        this._silenceEnabled = true;
                        logger.logBridge('Timer de silencio auto-reanudado', this.sessionId, '▶️');
                    }
                }, 3000);
                break;

            case 'resume_timer':
                // El usuario está hablando — reactivar timer
                if (this._silenceAutoResumeTimer) { clearTimeout(this._silenceAutoResumeTimer); this._silenceAutoResumeTimer = null; }
                this._silenceEnabled = true;
                break;
        }
    }

    /**
     * Adjunta el WebSocket de Twilio recibido en /atempo-media-stream.
     * Llamado por el Orchestrator cuando Twilio se conecta.
     * @param {WebSocket} ws
     */
    attachWebSocket(ws) {
        this.ws = ws;
        this._bindWebSocketEvents();
    }

    // ─────────────────────────────────────────────────────────
    // PRIVADO
    // ─────────────────────────────────────────────────────────

    _bindWebSocketEvents() {
        let mediaPacketCount = 0;

        this.ws.on('message', (message) => {
            try {
                const data = JSON.parse(message);
                switch (data.event) {

                    case 'start': {
                        this.streamSid  = data.start.streamSid;
                        // El sessionId puede llegar aquí o ya estar seteado por el Orchestrator
                        const sid = data.start.customParameters?.session;
                        if (sid && !this.sessionId) this.sessionId = sid;
                        logger.logBridge(`Stream iniciado — streamSid: ${this.streamSid}`, this.sessionId);
                        // Notificar al Orchestrator con el sessionId para que pueda conectar el agent
                        this._emitEvent('stream_started', { sessionId: this.sessionId, streamSid: this.streamSid });
                        break;
                    }

                    case 'media': {
                        mediaPacketCount++;
                        this._latestMediaTimestamp = data.media.timestamp;
                        // Reenviar audio al agent
                        this._emitAudio(data.media.payload);
                        // Resetear timer de silencio
                        this._resetSilenceTimer();
                        break;
                    }

                    case 'mark':
                        if (this._markQueue.length > 0) this._markQueue.shift();
                        break;

                    case 'stop':
                        logger.logBridge(`Stop recibido. Total paquetes: ${mediaPacketCount}`, this.sessionId);
                        this._clearSilenceTimers();
                        this._emitClose('twilio_stop');
                        break;

                    default:
                        break;
                }
            } catch (err) {
                logger.logError('Error procesando mensaje Twilio', err, this.sessionId);
            }
        });

        this.ws.on('close', () => {
            logger.logBridge('WebSocket Twilio cerrado', this.sessionId);
            this._clearSilenceTimers();
            this._emitClose('twilio_closed');
        });

        this.ws.on('error', (err) => {
            logger.logError('Error WebSocket Twilio', err, this.sessionId);
        });
    }

    _resetSilenceTimer() {
        if (!this._silenceEnabled) return;
        if (this._silenceTimer) clearTimeout(this._silenceTimer);
        this._silenceTimer = setTimeout(() => {
            logger.logBridge('Silencio detectado — forzando commit en OpenAI', this.sessionId, '🤐');
            this._emitEvent('silence_detected');
        }, this._silenceThresholdMs);
    }

    _clearSilenceTimers() {
        if (this._silenceTimer) { clearTimeout(this._silenceTimer); this._silenceTimer = null; }
        if (this._silenceAutoResumeTimer) { clearTimeout(this._silenceAutoResumeTimer); this._silenceAutoResumeTimer = null; }
    }
}

/** Genera el TwiML para redirigir la llamada al WebSocket stream de Twilio */
export function getTwimlAtempoResponse(host, sessionId) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="wss://${host}/atempo-media-stream">
      <Parameter name="session" value="${sessionId}" />
    </Stream>
  </Connect>
</Response>`;
}

/** TwiML para el flujo original (sin atempo) */
export function getTwimlResponse(host) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="wss://${host}/media-stream" />
  </Connect>
</Response>`;
}