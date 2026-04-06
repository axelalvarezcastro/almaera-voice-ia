/**
 * INTEGRATION: GoHighLevel (GHL)
 * Migrado de ghl.js. Maneja notas, tags, pipeline y calendario.
 * No sabe nada de audio, Twilio ni OpenAI.
 */

import { BaseIntegration } from './integration.interface.js';
import * as logger from '../shared/logger.js';

const GHL_BASE = 'https://services.leadconnectorhq.com';

export class GhlIntegration extends BaseIntegration {

    /**
     * @param {Object} config
     * @param {string} [config.apiKey]
     * @param {string} [config.locationId]
     * @param {string} [config.pipelineId]
     * @param {Object} [config.stages]   - { 'Categoría': 'stageId' }
     * @param {Object} [config.tags]     - { 'Categoría': ['tag1', 'tag2'] }
     */
    constructor(config = {}) {
        super(config);
        this.apiKey     = config.apiKey     || process.env.GHL_API_KEY;
        this.locationId = config.locationId || process.env.GHL_LOCATION_ID;
        this.pipelineId = config.pipelineId;
        this.stages     = config.stages || {};
        this.tags       = config.tags   || {};
    }

    // ─────────────────────────────────────────────────────────
    // PRE-VUELO
    // ─────────────────────────────────────────────────────────

    /** Obtiene slots disponibles antes de la llamada. */
    async prefetch(contactData) {
        try {
            const slots = await this.getFreeSlots(contactData.calendar_id);
            logger.logGHL(`Slots pre-fetched para ${contactData.first_name}`, '📅');
            return { slots };
        } catch (err) {
            logger.logError('Error en prefetch de slots', err);
            return { slots: null };
        }
    }

    // ─────────────────────────────────────────────────────────
    // DURANTE LA LLAMADA
    // ─────────────────────────────────────────────────────────

    /**
     * Consulta slots libres del calendario.
     * @param {string} calendarId
     * @param {Date} [startDate]
     * @param {Date} [endDate]
     */
    async getFreeSlots(calendarId, startDate, endDate) {
        if (!startDate) startDate = new Date();
        if (!endDate) {
            endDate = new Date(startDate);
            endDate.setDate(endDate.getDate() + 31);
        }
        // GHL v2 espera timestamps en ms
        const params = new URLSearchParams({
            startDate: startDate.getTime().toString(),
            endDate:   endDate.getTime().toString(),
            timezone:  'America/Mexico_City'
        });
        const res = await fetch(`${GHL_BASE}/calendars/${calendarId}/free-slots?${params}`, {
            headers: this._headers()
        });
        if (!res.ok) {
            const err = await res.text();
            throw new Error(`GHL getFreeSlots ${res.status}: ${err}`);
        }
        return res.json();
    }

    /**
     * Agenda una cita en el calendario.
     * @param {string} calendarId
     * @param {Object} contactData
     * @param {string} chosenSlot  - ISO 8601
     */
    async bookAppointment(calendarId, contactData, chosenSlot) {
        if (!chosenSlot) throw new Error('GHL bookAppointment: chosenSlot es requerido');
        const body = {
            calendarId,
            locationId:        contactData.location_id || this.locationId,
            contactId:         contactData.contact_id,
            startTime:         chosenSlot,
            title:             `Visita Showroom — ${contactData.first_name} ${contactData.last_name}`.trim(),
            appointmentStatus: 'confirmed',
            toNotify:          true
        };
        const res = await fetch(`${GHL_BASE}/calendars/events/appointments`, {
            method: 'POST', headers: this._headers(), body: JSON.stringify(body)
        });
        if (!res.ok) {
            const err = await res.text();
            throw new Error(`GHL bookAppointment ${res.status}: ${err}`);
        }
        const appt = await res.json();
        logger.logGHL(`Cita agendada para ${contactData.first_name}`, '✅');
        return appt;
    }

    // ─────────────────────────────────────────────────────────
    // POST-LLAMADA
    // ─────────────────────────────────────────────────────────

    /**
     * Guarda nota, agrega tags y mueve el lead en el pipeline.
     * @param {{ contactId, category, transcript, contactData }} result
     */
    async onCallEnded({ contactId, category, transcript, contactData }) {
        try {
            await this._saveNote(contactId, transcript, category, contactData);
        } catch (err) {
            logger.logError('Error guardando nota GHL', err);
        }
        try {
            const tagsForCategory = this.tags[category] || [];
            if (tagsForCategory.length > 0) await this._addTags(contactId, tagsForCategory);
        } catch (err) {
            logger.logError('Error agregando tags GHL', err);
        }
        const stageId = this.stages[category];
        if (stageId) {
            try {
                await this._moveToStage(contactId, stageId);
            } catch (err) {
                logger.logError(`Error moviendo stage GHL (${category})`, err);
            }
        }
    }

    // ─────────────────────────────────────────────────────────
    // PRIVADO
    // ─────────────────────────────────────────────────────────

    _headers(version = '2021-04-15') {
        return {
            'Authorization': `Bearer ${this.apiKey}`,
            'Content-Type':  'application/json',
            'Version':       version
        };
    }

    async _saveNote(contactId, transcript, category, contactData) {
        const fecha = new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' });
        const body = {
            title: `[${category}]`,
            body:  `📞 Transcripción de llamada — Isabelle / Urbano Park\n[${category}]\n🗓 ${fecha}\n\nCampaña: ${contactData?.campaign_source || '-'}\nProyecto: ${contactData?.project_name || '-'} | Oferta: ${contactData?.offer_type || '-'}\n\n--- TRANSCRIPCIÓN ---\n${transcript}`
        };
        const res = await fetch(`${GHL_BASE}/contacts/${contactId}/notes`, {
            method: 'POST', headers: this._headers(), body: JSON.stringify(body)
        });
        if (!res.ok) {
            const err = await res.text();
            throw new Error(`GHL saveNote ${res.status}: ${err}`);
        }
        logger.logGHL(`Nota guardada | Categoría: ${category}`, '📝');
        return res.json();
    }

    async _addTags(contactId, tags = []) {
        if (!Array.isArray(tags) || tags.length === 0) return;
        const res = await fetch(`${GHL_BASE}/contacts/${contactId}/tags`, {
            method: 'POST', headers: this._headers(), body: JSON.stringify({ tags })
        });
        if (!res.ok) {
            const err = await res.text();
            throw new Error(`GHL addTags ${res.status}: ${err}`);
        }
        logger.logGHL(`Tags agregados: ${tags.join(', ')}`, '🏷️');
        return res.json();
    }

    async _moveToStage(contactId, stageId) {
        if (!this.pipelineId) { logger.logWarn('GHL: pipelineId no configurado, omitiendo moveToStage'); return; }

        // 1. Buscar opportunity del contacto en el pipeline
        const searchUrl = new URL(`${GHL_BASE}/opportunities/search`);
        searchUrl.search = new URLSearchParams({
            contact_id:  contactId,
            location_id: this.locationId
        });
        const searchRes = await fetch(searchUrl.toString(), { headers: this._headers() });
        if (!searchRes.ok) throw new Error(`GHL search opportunity ${searchRes.status}: ${await searchRes.text()}`);

        const searchData   = await searchRes.json();
        const opportunities = searchData.opportunities || [];
        const opportunity  = opportunities.find(o => o.pipelineId === this.pipelineId);

        if (!opportunity) {
            logger.logWarn(`GHL: No se encontró opportunity en pipeline ${this.pipelineId} para contacto ${contactId}`);
            return;
        }

        // 2. Mover al stage
        const updateRes = await fetch(`${GHL_BASE}/opportunities/${opportunity.id}`, {
            method: 'PUT', headers: this._headers(),
            body: JSON.stringify({ pipelineStageId: stageId })
        });
        if (!updateRes.ok) throw new Error(`GHL moveStage ${updateRes.status}: ${await updateRes.text()}`);

        logger.logGHL(`Lead movido al stage ${stageId}`, '🚀');
        return updateRes.json();
    }
}