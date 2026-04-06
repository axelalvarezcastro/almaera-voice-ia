/**
 * RUTAS: Valentina — Web Call
 * Endpoint para sesiones web directas (sin Twilio).
 */

import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { orchestrator } from '../core/orchestrator.js';
import { WebTransport } from '../transports/web.transport.js';
import { GhlIntegration } from '../integrations/ghl.integration.js';
import * as logger from '../shared/logger.js';

// TODO: reemplazar por ValentinaAgent cuando esté creado
import { IsabelleAgent } from '../agents/isabelle-urbanopark/index.js';
import { ValentinaAgent } from '../agents/valentina-almaera/index.js';

export default async function valentinaRoutes(fastify) {

    /** GET /valentina — sirve el HTML de test */
    fastify.get('/valentina', async (req, reply) => {
        reply.type('text/html').send(readFileSync('./public/valentina-web.html', 'utf-8'));
    });

    /**
     * POST /valentina-web-call
     * Inicia una sesión web para el agente Valentina.
     * Body: { contact_id, first_name, last_name, objetivo_busqueda, tipo_entrega }
     * Responde: { sessionId }
     * El browser luego conecta WS a /atempo-stream?session=<sessionId>
     */
    fastify.post('/valentina-web-call', async (req, reply) => {
        const { contact_id, first_name, last_name, objetivo_busqueda, tipo_entrega } = req.body || {};

        if (!contact_id)        return reply.code(400).send({ error: 'contact_id es requerido' });
        if (!first_name)        return reply.code(400).send({ error: 'first_name es requerido' });
        if (!objetivo_busqueda) return reply.code(400).send({ error: 'objetivo_busqueda es requerido' });
        if (!tipo_entrega)      return reply.code(400).send({ error: 'tipo_entrega es requerido' });

        const sessionId   = randomUUID();
        const contactData = {
            sessionId,
            contact_id,
            first_name,
            last_name:        last_name        || '',
            objetivo_busqueda,
            tipo_entrega,
            location_id:      process.env.GHL_LOCATION_ID,
            calendar_id:      process.env.GHL_CALENDAR_ID,
            campaign_source:  'valentina-web',
            slots:            null,
        };

        const transport   = new WebTransport();
        const agent       = new ValentinaAgent(); // TODO: new ValentinaAgent()
        const integration = new GhlIntegration();

        try {
            await orchestrator.startSession(sessionId, contactData, { transport, agent, integration });
            logger.logSuccess(`Sesión Valentina web creada: ${sessionId}`, sessionId);
            reply.code(201).send({ sessionId });
        } catch (err) {
            logger.logError('Error creando sesión Valentina web', err, sessionId);
            reply.code(500).send({ error: err.message });
        }
    });
}
