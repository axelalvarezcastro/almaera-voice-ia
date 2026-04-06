/**
 * INTEGRATION: Mock
 * Sin llamadas a APIs reales. Para desarrollo y testing.
 */

import { BaseIntegration } from './integration.interface.js';

export class MockIntegration extends BaseIntegration {
    constructor(config = {}) {
        super(config);
        this.callLog = [];
    }

    async prefetch(contactData) {
        console.log('[MockIntegration] prefetch() →', contactData.first_name);
        return {
            slots: {
                '2025-03-24': { slots: ['2025-03-24T10:00:00', '2025-03-24T11:00:00', '2025-03-24T15:00:00'] },
                '2025-03-25': { slots: ['2025-03-25T10:00:00', '2025-03-25T16:00:00'] },
                '2025-03-26': { slots: ['2025-03-26T09:00:00', '2025-03-26T13:00:00'] },
            }
        };
    }

    async getFreeSlots(calendarId) {
        console.log('[MockIntegration] getFreeSlots() calendarId:', calendarId);
        this.callLog.push({ method: 'getFreeSlots', calendarId });
        return {
            '2025-03-24': { slots: ['2025-03-24T10:00:00', '2025-03-24T15:00:00'] },
            '2025-03-25': { slots: ['2025-03-25T10:00:00'] },
        };
    }

    async bookAppointment(calendarId, contactData, chosenSlot) {
        console.log('[MockIntegration] bookAppointment() slot:', chosenSlot);
        this.callLog.push({ method: 'bookAppointment', calendarId, chosenSlot });
        return { id: 'mock-appt-123', startTime: chosenSlot, status: 'confirmed' };
    }

    async onCallEnded({ contactId, category, transcript }) {
        console.log('[MockIntegration] onCallEnded() →', category);
        console.log('[MockIntegration] Transcript:\n', transcript);
        this.callLog.push({ method: 'onCallEnded', contactId, category });
    }
}