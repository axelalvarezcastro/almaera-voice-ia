/**
 * TOOLS: Isabelle — Urbano Park
 * Definición de las tools que OpenAI puede llamar. Migrado de atempo.js.
 */

export const tools = [
    {
        type: 'function',
        name: 'get_week_slots',
        description: 'Obtiene los horarios disponibles para una semana específica. Usar cuando el cliente no puede esta semana y pide ver la siguiente.',
        parameters: {
            type: 'object',
            properties: {
                week_number: {
                    type: 'integer',
                    description: 'Número de semana (1 = esta semana, 2 = siguiente, 3, 4). Máximo 4.'
                }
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
                slot_id: {
                    type: 'string',
                    description: 'ID del slot a verificar (ej: W1_24-03-2025_13:00)'
                }
            },
            required: ['slot_id']
        }
    },
    {
        type: 'function',
        name: 'book_appointment',
        description: 'Agenda la cita cuando el cliente confirmó el horario y check_slot_availability devolvió available: true.',
        parameters: {
            type: 'object',
            properties: {
                slot_id: {
                    type: 'string',
                    description: 'ID del slot a agendar'
                }
            },
            required: ['slot_id']
        }
    },
    {
        type: 'function',
        name: 'end_conversation',
        description: 'Termina la llamada. Usar cuando el cliente dice que no está interesado, después de dar la despedida.',
        parameters: {
            type: 'object',
            properties: {
                reason: {
                    type: 'string',
                    description: 'Motivo por el que se termina la llamada (ej: "Cliente no interesado", "Cita agendada")'
                }
            },
            required: ['reason']
        }
    }
];