/**
 * TOOLS: Valentina — Ícaro Capital / Almaera
 */

export const tools = [
    {
        type: 'function',
        name: 'get_week_slots',
        description: 'Obtiene los horarios disponibles para una semana específica (de 9 AM a 6 PM).',
        parameters: {
            type: 'object',
            properties: {
                week_number: { type: 'integer', description: 'Número de semana (1 = esta semana, 2 = siguiente). Máximo 4.' }
            },
            required: ['week_number']
        }
    },
    {
        type: 'function',
        name: 'check_slot_availability',
        description: 'Verifica en tiempo real si un slot sigue disponible antes de agendarlo. SIEMPRE llamar esto antes de book_appointment.',
        parameters: {
            type: 'object',
            properties: {
                slot_id: { type: 'string', description: 'ID del slot a verificar (ej: W1_24-03-2025_13:00)' }
            },
            required: ['slot_id']
        }
    },
    {
        type: 'function',
        name: 'book_appointment',
        description: 'Agenda la cita presencial o videollamada cuando el cliente confirmó el horario y check_slot_availability devolvió true.',
        parameters: {
            type: 'object',
            properties: {
                slot_id: { type: 'string', description: 'ID del slot a agendar' }
            },
            required: ['slot_id']
        }
    },
    {
        type: 'function',
        name: 'end_conversation',
        description: 'Termina la llamada. Usar cuando el cliente NO está interesado o no tiene presupuesto y no quiso la llamada con el broker, DESPUÉS de dar la despedida.',
        parameters: {
            type: 'object',
            properties: {
                reason: { type: 'string', description: 'Motivo por el que se termina la llamada (ej: "No le alcanza el presupuesto", "Cita agendada", "No interesado")' }
            },
            required: ['reason']
        }
    }
];