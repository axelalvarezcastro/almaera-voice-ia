/**
 * AGENT: Isabelle — Urbano Park
 * Toda la lógica de OpenAI Realtime migrada de atempo.js como clase.
 * No sabe nada de Twilio ni de GHL directamente.
 */

import WebSocket from 'ws';
import { BaseAgent } from '../agent.interface.js';
import { config } from './config.js';
import { buildSystemPrompt, buildGreeting } from './prompts.js';
import { tools } from './tools.js';
import { groupSlotsByWeek, groupSlots, findSlotById, formatSlotReadable, buildSlotList } from '../../shared/slot-helpers.js';
import * as logger from '../../shared/logger.js';

const OPENAI_URL = `wss://api.openai.com/v1/realtime?model=${config.model}`;
const OPENAI_HEADERS = () => ({
    Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    'OpenAI-Beta': 'realtime=v1'
});

// Eventos de OpenAI que no necesitamos loggear
const SKIP_LOG = new Set([
    'response.audio.delta', 'response.audio_transcript.delta',
    'response.output_item.done', 'response.content_part.added',
    'response.content_part.done', 'response.audio.done',
    'conversation.item.created', 'rate_limits.updated'
]);

export class IsabelleAgent extends BaseAgent {

    constructor() {
        super(config);
        this.openAiWs = null;

        // Estado de la conversación
        this.fullTranscript     = [];
        this.appointmentBooked  = null;
        this.noteSaved          = false;
        this.callTerminationReason = null;
        this.voicemailDetected  = false;
        this._weeksCache        = null;

        // Flags de control de flujo
        this.blockInterruptions         = true;  // 🔒 No interrumpir durante el primer saludo
        this.discardIncomingAudio       = true;  // 🔇 Ignorar audio hasta que el saludo termine
        this.hasActiveResponse          = false;
        this.waitingForFarewellDone     = false;
        this._sessionEnded              = false;  // Evita duplicados de end

        // Timers y timing
        this._silenceMonitorHandle      = null;
        this.speechStartedAt            = 0;
        this.speechStoppedAt            = 0;
        this.transcriptReceivedAt       = 0;
        this.responseCreateAt           = 0;
        this.lastResponseDoneAt         = 0;
        this.audioPacketsSinceLastResp  = 0;
    }

    // ─────────────────────────────────────────────────────────
    // CICLO DE VIDA
    // ─────────────────────────────────────────────────────────

    /**
     * Pre-calienta la conexión con OpenAI para eliminar el silencio inicial.
     * Llamado por el Orchestrator en cuanto se crea la sesión (antes de que Twilio conteste).
     */
    async prewarm(contactData) {
        logger.logAtempo('Pre-calentando conexión OpenAI...', null, '🔥');
        return new Promise((resolve, reject) => {
            const ws = new WebSocket(OPENAI_URL, { headers: OPENAI_HEADERS() });
            const timeout = setTimeout(() => { ws.close(); reject(new Error('Pre-warm timeout')); }, 10000);

            ws.on('open', () => {
                ws.send(JSON.stringify({
                    type: 'session.update',
                    session: this._buildSessionConfig(contactData)
                }));
            });
            ws.on('message', (data) => {
                try {
                    const event = JSON.parse(data);
                    if (event.type === 'session.updated') {
                        clearTimeout(timeout);
                        ws.removeAllListeners('message');
                        ws.removeAllListeners('error');
                        logger.logAtempo('✅ OpenAI pre-calentado y listo', null, '🔥');
                        resolve(ws);
                    } else if (event.type === 'error') {
                        clearTimeout(timeout); ws.close();
                        reject(new Error(JSON.stringify(event.error)));
                    }
                } catch { /* ignore */ }
            });
            ws.on('error', (err) => { clearTimeout(timeout); reject(err); });
        });
    }

    /**
     * Inicia el agent. Si viene prewarmedWs, lo usa; sino crea una conexión nueva.
     * @param {{ contactData, sessionId, prewarmedWs? }} context
     */
    async start({ contactData, sessionId, prewarmedWs = null, audioFormat = null }) {
        this.contactData = contactData;
        this.sessionId   = sessionId;
        this._weeksCache = null;
        this.audioFormat = audioFormat || this.audioFormat || config.inputAudioFormat;

        logger.callStarted(
            `${contactData.first_name} ${contactData.last_name}`,
            contactData.phone, sessionId
        );

        // Usar la conexión pre-calentada o crear una nueva
        if (prewarmedWs) {
            logger.logAtempo('Usando conexión pre-calentada', sessionId);
            this.openAiWs = prewarmedWs;
            this._bindOpenAiEvents();
            this._sendGreeting();
        } else {
            logger.logAtempo(`Conectando a OpenAI (${config.model})...`, sessionId);
            this.openAiWs = new WebSocket(OPENAI_URL, { headers: OPENAI_HEADERS() });
            this.openAiWs.on('open', () => {
                if (!this.openAiWs) return;  // La sesión fue cancelada antes de que abriera
                logger.logAtempo('WebSocket OpenAI abierto', sessionId);
                this.openAiWs.send(JSON.stringify({
                    type: 'session.update',
                    session: this._buildSessionConfig(contactData)
                }));
                this._sendGreeting();
            });
            this._bindOpenAiEvents();
        }

        if (this.enrichedData?.slots) {
            const { thisWeek, rest } = groupSlots(this.enrichedData.slots);
            this.emit('ui_event', { type: 'slots_data', thisWeek, rest });
        }
    }

    /** Cierra conexión con OpenAI y limpia recursos. */
    async stop() {
        this._stopSilenceMonitor();
        if (this.openAiWs && this.openAiWs.readyState === WebSocket.OPEN) {
            try { this.openAiWs.close(); } catch { /* ignore */ }
        }
        this.openAiWs = null;
    }

    /**
     * Recibe audio del usuario (del Transport) y lo reenvía a OpenAI.
     * @param {string} base64Chunk
     */
    receiveAudio(base64Chunk) {
        this.audioPacketsSinceLastResp++;
        this._audioRxTotal = (this._audioRxTotal || 0) + 1;

        if (this.discardIncomingAudio) {
            if (this._audioRxTotal === 1 || this._audioRxTotal % 50 === 0) {
                logger.logAtempo(`🔇 [audio #${this._audioRxTotal}] descartado — espera saludo activa`, this.sessionId);
            }
            return;
        }
        if (!this.openAiWs || this.openAiWs.readyState !== WebSocket.OPEN) {
            logger.logAtempo(`⚠️ [audio #${this._audioRxTotal}] descartado — OpenAI WS no disponible (readyState: ${this.openAiWs?.readyState})`, this.sessionId);
            return;
        }
        if (this._audioRxTotal === 1 || this._audioRxTotal % 50 === 0) {
            logger.logAtempo(`📤 [audio #${this._audioRxTotal}] enviado a OpenAI`, this.sessionId);
        }
        this.openAiWs.send(JSON.stringify({
            type: 'input_audio_buffer.append',
            audio: base64Chunk
        }));
    }

    /**
     * Maneja eventos del transport (silencio, estado de la llamada).
     * @param {'silence_detected'|'call_status'} event
     */
    handleTransportEvent(event, data = {}) {
        switch (event) {
            case 'silence_detected':
                // El transport detectó 1s de silencio — forzar commit si hay audio pendiente
                if (this.audioPacketsSinceLastResp < 5) return; // Audio insuficiente
                const msSinceLast = this.lastResponseDoneAt ? Date.now() - this.lastResponseDoneAt : Infinity;
                if (msSinceLast < 500 || this.hasActiveResponse) return;
                if (this.openAiWs?.readyState === WebSocket.OPEN) {
                    logger.logAtempo(`Forzando commit por silencio (${this.audioPacketsSinceLastResp} paquetes)`, this.sessionId, '🤐');
                    this.openAiWs.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
                    this.responseCreateAt = Date.now();
                    this.openAiWs.send(JSON.stringify({ type: 'response.create' }));
                    this.audioPacketsSinceLastResp = 0;
                }
                break;

            case 'call_status':
                // Twilio informó el estado de la llamada
                this.contactData.callStatus = data;
                const answeredByMachine = data.AnsweredBy === 'machine';
                if (answeredByMachine && !this.voicemailDetected) {
                    logger.logAtempo('Buzón de voz detectado por Twilio', this.sessionId, '📱');
                    this.voicemailDetected = true;
                    this._endCall('Buzón de voz (Twilio AnsweredBy=machine)');
                }
                break;
        }
    }

    // ─────────────────────────────────────────────────────────
    // PRIVADO: OpenAI events
    // ─────────────────────────────────────────────────────────

    _bindOpenAiEvents() {
        this.openAiWs.on('message', async (data) => {
            try {
                const event = JSON.parse(data);
                if (!SKIP_LOG.has(event.type) && event.error) {
                    logger.logError(`OpenAI ${event.type}`, new Error(JSON.stringify(event.error)), this.sessionId);
                }
                await this._handleOpenAiEvent(event);
            } catch (err) {
                logger.logError('Error procesando evento OpenAI', err, this.sessionId);
            }
        });

        this.openAiWs.on('error', (err) => logger.logError('Error WS OpenAI', err, this.sessionId));
        this.openAiWs.on('close', (code) => logger.logAtempo(`WS OpenAI cerrado (${code})`, this.sessionId));

        // Cerrar OpenAI si el transport cierra
        this.on('_transport_closed', () => this.stop());
    }

    async _handleOpenAiEvent(event) {
        switch (event.type) {

            case 'error':
                logger.logError('ERROR OpenAI:', new Error(JSON.stringify(event.error)), this.sessionId);
                this.hasActiveResponse = false;
                break;

            case 'session.created':
                logger.logAtempo(`Sesión OpenAI: ${event.session?.id}`, this.sessionId);
                break;

            case 'response.created':
                this.hasActiveResponse = true;
                this.responseCreateAt = this.responseCreateAt || Date.now();
                this.emit('ui_event', { type: 'ai_response_start' });
                break;

            case 'response.audio.delta':
                this.emit('audio_out', event.delta);
                break;

            case 'response.audio_transcript.delta':
                this.emit('ui_event', { type: 'transcript_delta', text: event.delta });
                break;

            case 'response.audio_transcript.done':
                if (event.transcript?.trim()) {
                    this.fullTranscript.push({ role: 'assistant', text: event.transcript.trim() });
                    logger.logIsabelle(event.transcript.trim(), null, this.sessionId);
                }
                break;

            case 'conversation.item.input_audio_transcription.completed':
                if (event.transcript?.trim()) {
                    const userText = event.transcript.trim();
                    this.transcriptReceivedAt = Date.now();
                    const lag = this.speechStoppedAt ? this.transcriptReceivedAt - this.speechStoppedAt : '?';
                    this.fullTranscript.push({ role: 'user', text: userText });
                    logger.logUsuario(userText, null, lag, this.sessionId);
                    this.emit('ui_event', { type: 'user_transcript', text: userText });
                    this._checkVoicemail(userText);
                    if (this.appointmentBooked) this._injectAppointmentReminder();
                }
                break;

            case 'input_audio_buffer.speech_started':
                this.speechStartedAt = Date.now();
                logger.logUsuario('🎤 Hablando...', null, null, this.sessionId);
                this._stopSilenceMonitor();
                this.emit('control', { type: 'resume_timer' });

                if (this.blockInterruptions) {
                    logger.logAtempo('🔒 Interrupción bloqueada — saludo en curso', this.sessionId);
                    break;
                }
                // Interrumpir respuesta actual
                this.emit('control', { type: 'interrupt' });
                if (this.hasActiveResponse) {
                    this.openAiWs.send(JSON.stringify({ type: 'response.cancel' }));
                    this.hasActiveResponse = false;
                }
                break;

            case 'input_audio_buffer.speech_stopped':
                this.speechStoppedAt = Date.now();
                const dur = this.speechStartedAt ? this.speechStoppedAt - this.speechStartedAt : '?';
                logger.logAtempo(`Dejó de hablar (${dur}ms)`, this.sessionId, '🔇');
                this._startSilenceMonitor();
                // server_vad hace commit y dispara response.create automáticamente
                break;

            case 'input_audio_buffer.committed':
                logger.logAtempo('Audio commiteado — procesando turno', this.sessionId, '📬');
                break;

            case 'response.function_call_arguments.done':
                logger.logTool(event.name, JSON.parse(event.arguments || '{}'), this.sessionId);
                await this._dispatchToolCall(event);
                break;

            case 'response.done': {
                const fromStop = this.speechStoppedAt ? Date.now() - this.speechStoppedAt : '?';
                logger.logAtempo(`response.done (desde fin habla: ${fromStop}ms)`, this.sessionId, '✅');
                this.lastResponseDoneAt = Date.now();
                this.hasActiveResponse  = false;
                this.responseCreateAt   = 0;
                this.emit('control', { type: 'pause_timer' });
                this.emit('ui_event', { type: 'ai_response_done' });

                // 🔓 Liberar bloqueo de interrupciones tras el primer saludo
                if (this.blockInterruptions) {
                    this.blockInterruptions = false;
                    logger.logAtempo('🔓 Bloqueo liberado — listo para interacción', this.sessionId);
                    if (this.openAiWs?.readyState === WebSocket.OPEN) {
                        this.openAiWs.send(JSON.stringify({ type: 'input_audio_buffer.clear' }));
                    }
                    setTimeout(() => {
                        this.discardIncomingAudio = false;
                        logger.logAtempo('🎤 Audio entrante habilitado', this.sessionId);
                    }, config.greetingAudioWaitMs);
                }

                // Si estábamos esperando que termine el audio de despedida, terminar
                if (this.waitingForFarewellDone) {
                    this.waitingForFarewellDone = false;
                    setTimeout(() => this._endCall('Cliente no interesado'), 800);
                } else {
                    this._startSilenceMonitor();
                }
                break;
            }

            case 'conversation.item.truncated':
                logger.logAtempo('Respuesta truncada por interrupción', this.sessionId, '✂️');
                break;

            default:
                if (!SKIP_LOG.has(event.type)) {
                    logger.logAtempo(`Evento no manejado: ${event.type}`, this.sessionId);
                }
                break;
        }
    }

    // ─────────────────────────────────────────────────────────
    // PRIVADO: Tools
    // ─────────────────────────────────────────────────────────

    async _dispatchToolCall(event) {
        let args;
        try { args = JSON.parse(event.arguments || '{}'); } catch { return; }

        switch (event.name) {
            case 'get_week_slots':         await this._handleGetWeekSlots(event.call_id, args);         break;
            case 'check_slot_availability': await this._handleCheckSlotAvailability(event.call_id, args); break;
            case 'book_appointment':       await this._handleBookAppointment(event.call_id, args);       break;
            case 'end_conversation':       await this._handleEndConversation(event.call_id, args);       break;
        }
    }

    async _handleGetWeekSlots(callId, args) {
        if (this.appointmentBooked) {
            return this._sendFunctionOutput(callId, {
                available: false, already_booked: true,
                message: `El cliente ya tiene una cita agendada para ${formatSlotReadable(this.appointmentBooked.slot)}.`
            });
        }
        const weeks   = this._getWeeksCache();
        const weekNum = args.week_number;
        const MAX     = 4;

        if (weekNum > MAX) {
            const lastLabel = weeks[weeks.length - 1]?.label || `semana ${weeks.length}`;
            return this._sendFunctionOutput(callId, {
                available: false,
                message: `Solo se pueden agendar citas con hasta 30 días de anticipación. La última semana disponible es ${lastLabel}.`
            });
        }
        const week = weeks.find(w => w.weekNum === weekNum);
        if (!week) {
            return this._sendFunctionOutput(callId, {
                available: false,
                message: `La semana ${weekNum} no está disponible (fuera del rango de 30 días).`
            });
        }
        if (week.isEmpty) {
            return this._sendFunctionOutput(callId, {
                available: false, week_label: week.label,
                message: `No hay disponibilidad para ${week.label}.`
            });
        }
        this._sendFunctionOutput(callId, {
            available: true, week_label: week.label,
            slots: week.slots.map(s => ({ id: s.id, fecha: s.fecha }))
        });
    }

    async _handleCheckSlotAvailability(callId, args) {
        if (this.appointmentBooked) {
            return this._sendFunctionOutput(callId, {
                available: false, already_booked: true,
                message: `Ya hay una cita agendada para ${formatSlotReadable(this.appointmentBooked.slot)}.`
            });
        }
        const slot = findSlotById(this._getWeeksCache(), args.slot_id);
        if (!slot) {
            return this._sendFunctionOutput(callId, {
                available: false,
                error: `El slot ${args.slot_id} no existe en la lista de disponibilidad.`
            });
        }
        this.emit('ui_event', { type: 'checking_availability' });
        const t0 = Date.now();
        try {
            const freshData = await this.integration.getFreeSlots(this.contactData.calendar_id);
            const freshIsos = buildSlotList(freshData);
            const slotTime  = new Date(slot.iso).getTime();
            const isAvail   = freshIsos.some(iso => new Date(iso).getTime() === slotTime);
            logger.logToolResult('check_slot', `${isAvail ? '✅' : '❌'} ${slot.id}`, Date.now() - t0, this.sessionId);
            this._sendFunctionOutput(callId, {
                available: isAvail, slot_id: slot.id, fecha: slot.fecha, iso: slot.iso
            });
        } catch (err) {
            logger.logError('Error verificando disponibilidad', err, this.sessionId);
            this._sendFunctionOutput(callId, { available: false, error: err.message });
        }
    }

    async _handleBookAppointment(callId, args) {
        if (this.appointmentBooked) {
            logger.logWarn('Doble agendamiento bloqueado', this.sessionId);
            return this._sendFunctionOutput(callId, {
                success: false, already_booked: true,
                message: `La cita ya fue agendada para ${formatSlotReadable(this.appointmentBooked.slot)}.`
            });
        }
        const slot = findSlotById(this._getWeeksCache(), args.slot_id);
        if (!slot) {
            return this._sendFunctionOutput(callId, { success: false, error: `Slot ${args.slot_id} no existe.` });
        }
        const t0 = Date.now();
        logger.logAtempo(`Agendando: ${slot.fecha} (${slot.id})`, this.sessionId, '📅');
        try {
            const appt = await this.integration.bookAppointment(
                this.contactData.calendar_id, this.contactData, slot.iso
            );
            this.appointmentBooked = { slot: slot.iso, slotFormatted: slot.fecha, appointment: appt };
            logger.logToolResult('book_appointment', `✅ ${slot.fecha}`, Date.now() - t0, this.sessionId);
            this.emit('ui_event', { type: 'appointment_booked', slot: slot.iso, slotFormatted: slot.fecha });
            this._sendFunctionOutput(callId, {
                success: true,
                message: `Cita agendada para ${slot.fecha}. Informa al cliente que su cita quedó confirmada, di la fecha completa en voz alta y despídete cordialmente. No intentes agendar otra cita.`
            });
            // Terminar la llamada después del tiempo configurado para la despedida
            setTimeout(() => this._endCall('Cita agendada correctamente'), config.appointmentEndDelayMs);
        } catch (err) {
            logger.logError('Error agendando', err, this.sessionId);
            this.emit('ui_event', { type: 'appointment_error', error: err.message });
            this._sendFunctionOutput(callId, { success: false, error: err.message });
        }
    }

    async _handleEndConversation(callId, args) {
        const reason = args.reason || 'Cliente termina conversación';
        logger.logAtempo(`end_conversation: ${reason}`, this.sessionId, '🛑');
        this._sendFunctionOutput(callId, { success: true, message: 'Llamada terminada' });
        // Dar tiempo para que el audio de despedida se reproduzca
        setTimeout(() => this._endCall(reason), config.endConversationDelayMs);
    }

    // ─────────────────────────────────────────────────────────
    // PRIVADO: Helpers
    // ─────────────────────────────────────────────────────────

    _sendGreeting() {
        const greeting = buildGreeting(this.contactData);
        this.responseCreateAt = Date.now();
        this.openAiWs.send(JSON.stringify({
            type: 'conversation.item.create',
            item: {
                type: 'message', role: 'user',
                content: [{ type: 'input_text', text: `EJECUCIÓN DEL SISTEMA: Di exactamente esto y nada más: ${greeting}` }]
            }
        }));
        this.openAiWs.send(JSON.stringify({ type: 'response.create' }));
        this.audioPacketsSinceLastResp = 0;
        logger.logAtempo('Saludo inicial enviado', this.sessionId, '👋');
    }

    _sendFunctionOutput(callId, output) {
        this.responseCreateAt = Date.now();
        this.openAiWs.send(JSON.stringify({
            type: 'conversation.item.create',
            item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(output) }
        }));
        this.openAiWs.send(JSON.stringify({ type: 'response.create' }));
        this.audioPacketsSinceLastResp = 0;
    }

    _buildSessionConfig(contactData) {
        return {
            modalities: ['audio', 'text'],
            instructions: buildSystemPrompt(contactData, this.enrichedData),
            voice: config.voice,
            input_audio_format:  this.audioFormat,
            output_audio_format: this.audioFormat,
            input_audio_transcription: {
                model: 'gpt-4o-mini-transcribe', language: config.language
            },
            turn_detection: this.audioFormat === 'pcm16'
                ? { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 500 }
                : null,
            temperature:  config.temperature,
            tools,
            tool_choice: 'auto'
        };
    }

    _getWeeksCache() {
        if (!this._weeksCache) {
            this._weeksCache = groupSlotsByWeek(this.enrichedData?.slots);
        }
        return this._weeksCache;
    }

    _checkVoicemail(text) {
        if (this.voicemailDetected) return;
        const isVoicemail = config.voicemailPatterns.some(p => p.test(text));
        if (isVoicemail) {
            logger.logAtempo('📱 Buzón de voz detectado en transcripción', this.sessionId, '📱');
            this.voicemailDetected = true;
            this._stopSilenceMonitor();
            if (this.hasActiveResponse) {
                this.openAiWs.send(JSON.stringify({ type: 'response.cancel' }));
                this.hasActiveResponse = false;
            }
            this._endCall('Buzón de voz detectado');
        }
    }

    _injectAppointmentReminder() {
        this.openAiWs.send(JSON.stringify({
            type: 'conversation.item.create',
            item: {
                type: 'message', role: 'system',
                content: [{ type: 'input_text', text: `IMPORTANTE: La cita ya fue agendada para ${formatSlotReadable(this.appointmentBooked.slot)}. No ofrezcas nuevos horarios ni intentes agendar otra cita.` }]
            }
        }));
    }

    _startSilenceMonitor() {
        this._stopSilenceMonitor();
        this._silenceMonitorHandle = setTimeout(() => {
            logger.logAtempo('Silencio del usuario > 25s — terminando', this.sessionId, '🔕');
            this._endCall('Silencio prolongado del cliente');
        }, config.maxSilenceMs);
    }

    _stopSilenceMonitor() {
        if (this._silenceMonitorHandle) {
            clearTimeout(this._silenceMonitorHandle);
            this._silenceMonitorHandle = null;
        }
    }

    _endCall(reason) {
        if (this._sessionEnded) return;
        this._sessionEnded = true;
        this.callTerminationReason = reason;
        logger.logAtempo(`Terminando llamada: ${reason}`, this.sessionId, '📞');
        this._stopSilenceMonitor();

        // Determinar categoría
        const category = this._determineCategory(reason);

        // Construir transcripción
        const transcript = this.fullTranscript.length > 0
            ? this.fullTranscript.map(m =>
                `${m.role === 'assistant' ? 'Isabelle' : (this.contactData?.first_name || 'Cliente')}: ${m.text}`
            ).join('\n')
            : '(Sin transcripción capturada)';

        // Emitir evento al Orchestrator para que llame a integration.onCallEnded()
        this.emit('call_ended', {
            category,
            transcript,
            appointmentBooked: this.appointmentBooked,
            voicemailDetected: this.voicemailDetected,
            reason
        });

        // Cerrar OpenAI
        this.stop();
    }

    _determineCategory(reason) {
        const callStatus  = this.contactData?.callStatus;
        const userSpoke   = this.fullTranscript.some(m => m.role === 'user');

        if (this.appointmentBooked)                       return 'Agendó cita';
        if (reason?.includes('Silencio prolongado'))      return 'Cortó la llamada';
        if (reason?.toLowerCase().includes('no interesado')) return 'No está interesado';
        if (this.voicemailDetected || callStatus?.AnsweredBy === 'machine') return 'No atendió';
        if (['no-answer','busy','failed','canceled'].includes(callStatus?.CallStatus)) return 'No atendió';
        if (callStatus?.CallStatus === 'completed' && !reason)  return 'Cortó la llamada';
        if (userSpoke) return 'No está interesado';
        return 'No atendió';
    }
}