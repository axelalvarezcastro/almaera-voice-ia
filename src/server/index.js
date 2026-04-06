/**
 * SERVER
 * Solo rutas HTTP y WebSocket. Cero lógica de negocio.
 * Toda la lógica está en el Orchestrator y sus módulos.
 */

import Fastify from 'fastify';
import fastifyFormBody from '@fastify/formbody';
import fastifyWs from '@fastify/websocket';
import { readFileSync } from 'fs';
import { randomUUID } from 'crypto';
import dotenv from 'dotenv';

// ─── Módulos del sistema ───────────────────────────────────────────────────────
import valentinaRoutes from './valentina.routes.js';
import { orchestrator } from '../core/orchestrator.js';
import { sessionManager } from '../core/session.manager.js';
import { TwilioTransport, getTwimlAtempoResponse, getTwimlResponse } from '../transports/twilio.transport.js';
import { WebTransport } from '../transports/web.transport.js';
import { IsabelleAgent } from '../agents/isabelle-urbanopark/index.js';
import { GhlIntegration } from '../integrations/ghl.integration.js';
import { config as isabelleCfg } from '../agents/isabelle-urbanopark/config.js';
import * as logger from '../shared/logger.js';

// ─── Env ───────────────────────────────────────────────────────────────────────
const env = process.env.NODE_ENV || 'develop';
dotenv.config({ path: `.env.${env}` });

if (!process.env.OPENAI_API_KEY) {
    console.error('❌ Missing OPENAI_API_KEY');
    process.exit(1);
}


// ─── Fastify ───────────────────────────────────────────────────────────────────
const fastify = Fastify();
fastify.register(fastifyFormBody);
fastify.register(fastifyWs);
fastify.register(valentinaRoutes);
const PORT = process.env.PORT || 5050;


// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Construye la integration GHL con la config del agent activo */
function makeGhlIntegration() {
    return new GhlIntegration({
        pipelineId: isabelleCfg.pipelineId,
        stages:     isabelleCfg.stages,
        tags:       isabelleCfg.tags,
    });
}

/** Construye el payload de contactData desde el body del webhook de GHL */
function parseContactPayload(payload) {
    return {
        sessionId:       null,  // asignado luego
        campaign_source: payload.campaign_source || 'Envio_Masivo_Atempo',
        location_id:     payload.location_id || process.env.GHL_LOCATION_ID,
        contact_id:      payload.contact_id,
        first_name:      payload.first_name || 'cliente',
        last_name:       payload.last_name  || '',
        phone:           payload.phone      || '',
        email:           payload.email      || '',
        calendar_id:     payload.calendar_id || process.env.GHL_CALENDAR_ID,
        project_name:    payload.project_name || 'Urbano Park',
        offer_type:      payload.offer_type   || 'Lista Cero / VIP',
        slots:           null,  // llenado por el prefetch
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// RUTAS HTTP
// ─────────────────────────────────────────────────────────────────────────────

// --- FRONT ------------------------
fastify.get('/', async (request, reply) => {
    const html = readFileSync('./public/test-web.html', 'utf-8');
    reply.type('text/html').send(html);
});

fastify.get('/status', async (req, reply) => {
    reply.send({ message: 'Voice-AI Platform running ✅', sessions: sessionManager.count() });
});

// Frontends estáticos
fastify.get('/atempo',        async (req, reply) => reply.type('text/html').send(readFileSync('./public/atempo.html', 'utf-8')));
fastify.get('/twilio-atempo', async (req, reply) => reply.type('text/html').send(readFileSync('./public/twilio-atempo.html', 'utf-8')));
fastify.get('/direct',        async (req, reply) => reply.type('text/html').send(readFileSync('./public/index.html', 'utf-8')));

// ─── Webhook principal: GHL llama acá para iniciar una llamada ────────────────
// POST /atempo-call
// Body: { contact_id, first_name, last_name, phone, email, calendar_id,
//          project_name, offer_type, campaign_source, location_id }
fastify.post('/atempo-call', async (req, reply) => {
    const payload = req.body;
    if (!payload?.contact_id) {
        return reply.code(400).send({ error: 'contact_id es requerido' });
    }

    const sessionId   = randomUUID();
    const contactData = parseContactPayload(payload);
    contactData.sessionId = sessionId;

    // Instanciar los módulos para esta llamada
    const transport   = new TwilioTransport({ phone: contactData.phone });
    const agent       = new IsabelleAgent();
    const integration = makeGhlIntegration();

    try {
        const { callSid } = await orchestrator.startSession(sessionId, contactData, {
            transport, agent, integration
        });
        logger.logSuccess(`Sesión creada: ${sessionId} | CallSid: ${callSid}`, sessionId);
        reply.send({ success: true, sessionId, callSid });
    } catch (err) {
        logger.logError('Error iniciando sesión', err);
        reply.code(500).send({ error: err.message });
    }
});

// ─── Datos de sesión (para el browser/monitor) ────────────────────────────────
fastify.get('/atempo-session/:id', async (req, reply) => {
    const session = sessionManager.get(req.params.id);
    if (!session) return reply.code(404).send({ error: 'Sesión no encontrada o expirada' });
    const d = session.contactData;
    reply.send({
        first_name:      d.first_name,
        last_name:       d.last_name,
        phone:           d.phone,
        email:           d.email,
        project_name:    d.project_name,
        offer_type:      d.offer_type,
        campaign_source: d.campaign_source,
        calendar_id:     d.calendar_id,
        slots:           session.enrichedData?.slots || null
    });
});

// ─── TwiML: Twilio llama acá para obtener las instrucciones de stream ─────────
fastify.all('/atempo-incoming', async (req, reply) => {
    const sessionId = req.query?.session || req.body?.session;
    reply.type('text/xml').send(getTwimlAtempoResponse(req.headers.host, sessionId));
});

// TwiML flujo original (sin atempo, para compatibilidad)
fastify.all('/incoming-call', async (req, reply) => {
    reply.type('text/xml').send(getTwimlResponse(req.headers.host));
});

// ─── Status callback de Twilio ────────────────────────────────────────────────
fastify.post('/call-status', async (req, reply) => {
    const sessionId = req.query?.session;
    await orchestrator.handleCallStatus(sessionId, req.body);
    reply.send({ success: true });
});

// ─── GHL API proxy: slots (para el frontend) ──────────────────────────────────
fastify.get('/api/ghl/slots/:calendarId', async (req, reply) => {
    try {
        const ghl   = makeGhlIntegration();
        const slots = await ghl.getFreeSlots(req.params.calendarId);
        reply.send(slots);
    } catch (err) {
        reply.code(500).send({ error: err.message });
    }
});

// ─── Sesión web (browser WebSocket, sin Twilio) ───────────────────────────────
// POST /web-call
// Body JSON: { first_name, last_name, contact_id, calendar_id, ... }
// Devuelve { sessionId }; el browser luego conecta a WS /atempo-stream?session=<id>
fastify.post('/web-call', async (req, reply) => {
    const payload = req.body;
    if (!payload?.first_name) return reply.code(400).send({ error: 'first_name es requerido' });

    const sessionId   = randomUUID();
    const contactData = parseContactPayload({ ...payload, sessionId });
    contactData.sessionId = sessionId;

    const transport   = new WebTransport();
    const agent       = new IsabelleAgent();
    const integration = makeGhlIntegration();

    try {
        await orchestrator.startSession(sessionId, contactData, { transport, agent, integration });
        logger.logSuccess(`Sesión web creada: ${sessionId}`, sessionId);
        reply.code(201).send({ sessionId });
    } catch (err) {
        logger.logError('Error creando sesión web', err, sessionId);
        reply.code(500).send({ error: err.message });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// RUTAS WEBSOCKET
// ─────────────────────────────────────────────────────────────────────────────

fastify.register(async (fastify) => {

    // Twilio Media Stream → Orchestrator
    fastify.get('/atempo-media-stream', { websocket: true }, (conn) => {
        const ws = conn.socket || conn;
        orchestrator.handleTwilioMediaStream(ws);
    });

    // Browser stream (WebTransport) → Orchestrator
    fastify.get('/atempo-stream', { websocket: true }, (conn, req) => {
        const ws = conn.socket || conn;
        const sessionId = req.query?.session;
        if (!sessionId) {
            try { ws.send(JSON.stringify({ type: 'error', message: 'session query param requerido' })); } catch {}
            ws.close();
            return;
        }
        // Crear transport web para esta sesión si no existe aún
        const session = sessionManager.get(sessionId);
        if (!session) {
            try { ws.send(JSON.stringify({ type: 'error', message: 'Sesión inválida o expirada' })); } catch {}
            ws.close();
            return;
        }
        // Si la sesión fue creada sin transport (ej: POST /start-call para UI directa)
        if (!session.transport) {
            const transport   = new WebTransport();
            const agent       = new IsabelleAgent();
            const integration = makeGhlIntegration();
            session.transport   = transport;
            session.agent       = agent;
            session.integration = integration;
            agent.setIntegration(integration);
            agent.setEnrichedData(session.enrichedData || {});
        }
        orchestrator.handleBrowserWebSocket(ws, sessionId);
    });

    // Monitor browser: recibe todos los eventos de la sesión en tiempo real
    fastify.get('/atempo-monitor', { websocket: true }, (conn, req) => {
        const ws = conn.socket || conn;
        const sessionId = req.query?.session;
        if (!sessionId) { ws.close(); return; }
        orchestrator.registerMonitor(ws, sessionId);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// START
// ─────────────────────────────────────────────────────────────────────────────

fastify.listen({ port: PORT, host: '0.0.0.0' }, (err) => {
    if (err) { console.error(err); process.exit(1); }
    console.log(`\n🚀 Voice-AI Platform corriendo en puerto ${PORT}`);
    console.log(`   Env: ${env}`);
});