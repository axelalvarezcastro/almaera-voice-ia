/**
 * TRANSPORT: Web (Browser WebSocket)
 * Audio directo desde/hacia un browser via WebSocket.
 * No hay llamada saliente — el browser se conecta al servidor.
 */

import { BaseTransport } from './transport.interface.js';
import * as logger from '../shared/logger.js';

export class WebTransport extends BaseTransport {

    constructor(config = {}) {
        super();
        this.sessionId = null;
        this.ws = null;
        this.audioFormat = config.audioFormat || 'pcm16';
    }

    getAudioFormat() { return 'pcm16'; }

    /** En Web no hay llamada saliente. Solo registra el sessionId. */
    async start(sessionId) {
        this.sessionId = sessionId;
        logger.logInfo(`WebTransport listo para sesión ${sessionId}`);
    }

    async stop() {
        if (this.ws && this.ws.readyState === 1) {
            try { this.ws.send(JSON.stringify({ type: 'end_call' })); } catch { /* ignore */ }
            try { this.ws.close(); } catch { /* ignore */ }
        }
        this.ws = null;
    }

    sendAudio(base64Chunk) {
        if (!this.ws || this.ws.readyState !== 1) return;
        this.ws.send(JSON.stringify({ type: 'audio', data: base64Chunk }));
    }

    sendControl(type, data = {}) {
        if (!this.ws || this.ws.readyState !== 1) return;
        switch (type) {
            case 'interrupt':
            case 'interrupt_hard':
                this.ws.send(JSON.stringify({ type: 'interrupt' }));
                break;
            case 'end_call':
                this.ws.send(JSON.stringify({ type: 'end_call' }));
                setTimeout(() => this.stop(), 500);
                break;
            case 'pause_timer':
            case 'resume_timer':
                // El browser maneja su propio VAD — no aplica
                break;
        }
    }

    /**
     * Adjunta el WebSocket del browser.
     * Llamado por el Orchestrator cuando el browser se conecta a /atempo-stream.
     */
    attachWebSocket(ws) {
        this.ws = ws;
        this._bindWebSocketEvents();
    }

    _bindWebSocketEvents() {
        this._audioRxCount = 0;
        this.ws.on('message', (message) => {
            try {
                const data = JSON.parse(message);
                if (data.type === 'audio') {
                    this._audioRxCount++;
                    if (this._audioRxCount === 1 || this._audioRxCount % 50 === 0) {
                        logger.logInfo(`📥 [transport audio #${this._audioRxCount}] recibido del browser`, this.sessionId);
                    }
                    this._emitAudio(data.data);
                } else if (data.type === 'stop') {
                    this._emitClose('user_stopped');
                }
            } catch (err) {
                logger.logError('Error procesando mensaje WebTransport', err, this.sessionId);
            }
        });

        this.ws.on('close', () => {
            logger.logInfo(`WebTransport cerrado`, this.sessionId);
            this._emitClose('browser_closed');
        });

        this.ws.on('error', (err) => {
            logger.logError('Error WebSocket browser', err, this.sessionId);
        });
    }

    /** Envía eventos de estado al browser (transcript, slots, etc.) */
    sendUiEvent(type, data = {}) {
        if (!this.ws || this.ws.readyState !== 1) return;
        this.ws.send(JSON.stringify({ type, ...data }));
    }
}