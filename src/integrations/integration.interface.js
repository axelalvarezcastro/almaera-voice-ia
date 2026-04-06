/**
 * CONTRATO: Integration
 * Maneja comunicación con servicios externos (CRM, calendarios).
 * No sabe nada de audio, Twilio ni OpenAI.
 */

export class BaseIntegration {
    constructor(config = {}) { this.config = config; }

    async prefetch(contactData)                           { throw new Error('prefetch() no implementado'); }
    async getFreeSlots(calendarId, startDate, endDate)    { throw new Error('getFreeSlots() no implementado'); }
    async bookAppointment(calendarId, contactData, slot)  { throw new Error('bookAppointment() no implementado'); }
    async onCallEnded(result)                             { throw new Error('onCallEnded() no implementado'); }
}