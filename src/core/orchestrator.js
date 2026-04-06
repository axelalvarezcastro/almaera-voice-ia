/**
 * ORCHESTRATOR
 * El único lugar donde las 3 capas se conocen entre sí.
 * Conecta Transport ↔ Agent ↔ Integration.
 *
 * Responsabilidades:
 *   - Crear sesiones y orquestar el inicio de una llamada
 *   - Conectar los eventos entre las capas (sin que ellas se conozcan)
 *   - Manejar el fin de la llamada y persistir resultados
 *   - Gestionar WebSockets de Twilio y de monitores browser
 */

import { sessionManager } from './session.manager.js';
import { groupSlots } from '../shared/slot-helpers.js';
import * as logger from '../shared/logger.js';

export class Orchestrator {

    constructor() {
        // Monitores browser: sessionId → Set<WebSocket>
        this._monitors = new Map();
        // Twilio WS pendientes (aún sin sessionId): los que acaban de conectar
        this._pendingTwilioWs = new Set();
    }

    // ─────────────────────────────────────────────────────────
    // INICIO DE SESIÓN
    // ─────────────────────────────────────────────────────────

    /**
     * Crea una sesión y dispara la llamada.
     * @param {string} sessionId   - UUID generado por el server
     * @param {Object} contactData
     * @param {Object} deps        - { transport, agent, integration }
     * @returns {Promise<Object>}  - { callSid }
     */
    async startSession(sessionId, contactData, { transport, agent, integration }) {
        const session = sessionManager.create(sessionId, contactData);
        session.transport   = transport;
        session.agent       = agent;
        session.integration = integration;

        // 1. Pre-fetch de datos (slots, historial, etc.)
        try {
            session.enrichedData = await integration.prefetch(contactData);
            contactData.slots    = session.enrichedData.slots;  // backward compat
            logger.logInfo(`Prefetch OK para ${contactData.first_name}`, sessionId);
        } catch (err) {
            logger.logError('Error en prefetch', err, sessionId);
            session.enrichedData = {};
        }

        // 2. Configurar el agent con integration, datos enriquecidos y formato de audio
        agent.setIntegration(integration);
        agent.setEnrichedData(session.enrichedData);
        agent.audioFormat = transport.getAudioFormat();

        // 3. Pre-calentar OpenAI en background
        agent.prewarm(contactData)
            .then(prewarmedWs => {
                session.prewarmedWs = prewarmedWs;
                logger.logSuccess('OpenAI pre-calentado', sessionId);
            })
            .catch(err => logger.logError('Error pre-calentando OpenAI', err, sessionId));

        // 4. Iniciar la llamada (transport lanza la llamada saliente)
        let callSid = null;
        try {
            callSid = await transport.start(sessionId);
            session.callSid = callSid;
            session.status  = 'active';
        } catch (err) {
            logger.logError('Error iniciando transport', err, sessionId);
            sessionManager.destroy(sessionId);
            throw err;
        }

        return { callSid };
    }

    // ─────────────────────────────────────────────────────────
    // GESTIÓN DE WEBSOCKETS DE TWILIO
    // ─────────────────────────────────────────────────────────

    /**
     * Recibe el WebSocket de Twilio (de /atempo-media-stream).
     * El sessionId llega en el primer evento 'start', así que esperamos ese evento.
     */
    handleTwilioMediaStream(ws) {
        // Primer mensaje con event='start' trae el sessionId en customParameters
        const onFirstMessage = (message) => {
            try {
                const data = JSON.parse(message);
                if (data.event !== 'start') return;  // Esperar el 'start'
                ws.removeListener('message', onFirstMessage);

                const sessionId = data.start?.customParameters?.session;
                const session   = sessionId ? sessionManager.get(sessionId) : null;

                if (!session || !session.transport) {
                    logger.logError(`No hay sesión o transport para sessionId: ${sessionId}`);
                    ws.close();
                    return;
                }

                // Adjuntar el WS al transport (que ya sabe cómo procesar el evento 'start')
                // IMPORTANTE: volver a emitir el mensaje 'start' para que el transport lo procese
                session.transport.attachWebSocket(ws);

                // El transport no vio este primer mensaje, lo re-emitimos
                session.transport.ws.emit('message', message);

                // Conectar transport ↔ agent una sola vez
                this._connectTransportToAgent(session);

            } catch (err) {
                logger.logError('Error en primer mensaje Twilio', err);
                ws.close();
            }
        };
        ws.on('message', onFirstMessage);
        ws.on('close', () => ws.removeListener('message', onFirstMessage));
    }

    /**
     * Recibe el WebSocket del browser (de /atempo-stream).
     * A diferencia de Twilio, aquí el sessionId viene en la query string.
     */
    handleBrowserWebSocket(ws, sessionId) {
        const session = sessionManager.get(sessionId);
        if (!session || !session.transport) {
            logger.logWarn(`Browser WS: sesión inválida ${sessionId}`);
            try { ws.send(JSON.stringify({ type: 'error', message: 'Sesión inválida o expirada' })); } catch {}
            ws.close();
            return;
        }

        // Adjuntar al transport (WebTransport)
        session.transport.attachWebSocket(ws);
        this._connectTransportToAgent(session);

        // Iniciar el agent para el flujo Web
        this._startAgent(session);
    }

    // ─────────────────────────────────────────────────────────
    // GESTIÓN DE MONITORES
    // ─────────────────────────────────────────────────────────

    /**
     * Registra un WebSocket de monitor browser para una sesión.
     * El monitor recibe todos los ui_events del agent.
     */
    registerMonitor(ws, sessionId) {
        if (!this._monitors.has(sessionId)) this._monitors.set(sessionId, new Set());
        this._monitors.get(sessionId).add(ws);
        logger.logInfo(`Monitor registrado para sesión ${sessionId}`);
        ws.on('close', () => this._monitors.get(sessionId)?.delete(ws));
    }

    _broadcastToMonitors(sessionId, data) {
        const monitors = this._monitors.get(sessionId);
        if (!monitors || monitors.size === 0) return;
        const msg = typeof data === 'string' ? data : JSON.stringify(data);
        for (const ws of monitors) {
            try { ws.send(msg); } catch { /* ignore monitor errors */ }
        }
    }

    // ─────────────────────────────────────────────────────────
    // ESTADO DE LA LLAMADA (Twilio statusCallback)
    // ─────────────────────────────────────────────────────────

    /**
     * Maneja el webhook POST /call-status de Twilio.
     * Migrado de index.js → ruta /call-status.
     */
    async handleCallStatus(sessionId, statusBody) {
        if (!sessionId || !sessionManager.has(sessionId)) return;
        const session = sessionManager.get(sessionId);

        const { CallStatus, DialCallStatus, AnsweredBy, CallSid } = statusBody;
        session.contactData.callStatus = { CallStatus, DialCallStatus, AnsweredBy, CallSid, timestamp: new Date().toISOString() };

        logger.logCallStatus(
            `${CallStatus} | AnsweredBy: ${AnsweredBy} | Dial: ${DialCallStatus}`,
            sessionId, '📊'
        );

        const neverAnswered  = ['no-answer','busy','failed','canceled'].includes(CallStatus);
        const answeredByMachine = AnsweredBy === 'machine';

        // Caso: nunca fue contestada o contestó buzón
        if ((neverAnswered || answeredByMachine) && !session._callEndedHandled) {
            session._callEndedHandled = true;

            if (session.transport) {
                try { await session.transport.stop(); } catch { /* ignore */ }
            }

            const category = 'No atendió';
            const note     = `Campaña: ${session.contactData.campaign_source || '-'}\nProyecto: ${session.contactData.project_name} | Oferta: ${session.contactData.offer_type}\n❌ No atendió (Twilio: ${CallStatus})`;

            try {
                await session.integration.onCallEnded({
                    contactId:   session.contactData.contact_id,
                    category,
                    transcript:  note,
                    contactData: session.contactData
                });
            } catch (err) {
                logger.logError('Error en onCallEnded (no-answer)', err, sessionId);
            }

            logger.callEnded(
                `${session.contactData.first_name} ${session.contactData.last_name}`,
                sessionId, null, category
            );
            sessionManager.destroy(sessionId);
        }

        // Si el agent está activo, notificarle el callStatus
        if (session.agent) {
            session.agent.handleTransportEvent('call_status', session.contactData.callStatus);
        }
    }

    // ─────────────────────────────────────────────────────────
    // PRIVADO: Conectar transport ↔ agent
    // ─────────────────────────────────────────────────────────

    _connectTransportToAgent(session) {
        if (session._connected) return;  // Evitar doble binding
        session._connected = true;

        const { transport, agent } = session;

        // Transport → Agent: audio del usuario
        transport.onAudio((base64Chunk) => {
            agent.receiveAudio(base64Chunk);
        });

        // Transport → Agent: eventos (silencio, etc.)
        transport.onEvent((event, data) => {
            agent.handleTransportEvent(event, data);
        });

        // Transport → Orchestrator: cierre de conexión
        transport.onClose(async (reason) => {
            logger.logBridge(`Transport cerrado: ${reason}`, session.id);
            this._broadcastToMonitors(session.id, { type: 'call_ended' });
            this._monitors.delete(session.id);

            // Si el agent no terminó la llamada naturalmente, guardar nota ahora
            if (!session._callEndedHandled) {
                session._callEndedHandled = true;
                try {
                    await session.agent.stop();
                } catch { /* ignore */ }
            }
        });

        // Agent → Transport: audio para el usuario
        agent.on('audio_out', (base64Chunk) => {
            transport.sendAudio(base64Chunk);
        });

        // Agent → Transport: señales de control (interrupt, pause_timer, etc.)
        agent.on('control', ({ type, data }) => {
            transport.sendControl(type, data);
        });

        // Agent → Monitor: eventos de UI (transcripts, slots, etc.)
        agent.on('ui_event', (eventData) => {
            this._broadcastToMonitors(session.id, eventData);
            // Si hay un WebTransport, también enviarle los ui_events
            if (session.transport.sendUiEvent) {
                session.transport.sendUiEvent(eventData.type, eventData);
            }
        });

        // Agent → Orchestrator: llamada terminada naturalmente
        agent.on('call_ended', async ({ category, transcript, appointmentBooked }) => {
            if (session._callEndedHandled) return;
            session._callEndedHandled = true;

            logger.logAtempo(`call_ended: ${category}`, session.id, '🏁');

            try {
                await session.integration.onCallEnded({
                    contactId:   session.contactData.contact_id,
                    category,
                    transcript,
                    contactData: session.contactData
                });
            } catch (err) {
                logger.logError('Error en onCallEnded', err, session.id);
            }

            try { await transport.stop(); } catch { /* ignore */ }

            logger.callEnded(
                `${session.contactData.first_name} ${session.contactData.last_name}`,
                session.id, null, category,
                category === 'Agendó cita'
            );

            this._broadcastToMonitors(session.id, { type: 'call_ended', category });
            this._monitors.delete(session.id);
            sessionManager.destroy(session.id);
        });

        // Iniciar el agent (para el flujo Twilio: el transport ya llamó al número,
        // ahora el agent se conecta a OpenAI y espera audio)
        this._startAgent(session);
    }

    async _startAgent(session) {
        if (session._agentStarted) return;
        session._agentStarted = true;

        const prewarmedWs = session.prewarmedWs || null;
        session.prewarmedWs = null;  // Evitar reutilización

        try {
            await session.agent.start({
                contactData: session.contactData,
                sessionId:   session.id,
                prewarmedWs,
                audioFormat: session.transport.getAudioFormat()
            });
        } catch (err) {
            logger.logError('Error iniciando agent', err, session.id);
        }
    }
}

export const orchestrator = new Orchestrator();