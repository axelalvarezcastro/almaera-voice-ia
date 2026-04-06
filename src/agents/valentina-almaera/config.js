/**
 * CONFIG: Valentina — Ícaro Capital / Almaera
 * Todo lo específico del proyecto/cliente vive acá.
 */

export const config = {
    // OpenAI
    model:             process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime-mini-2025-12-15',
    voice:             'shimmer', // 'shimmer' o 'alloy' suelen funcionar bien para perfiles femeninos profesionales
    inputAudioFormat:  'g711_ulaw',
    outputAudioFormat: 'g711_ulaw',
    language:          'es',
    temperature:       0.6,
    vadThreshold:      0.3,
    vadPrefixPaddingMs: 100,
    vadSilenceDurationMs: 500,

    // Comportamiento de la llamada
    silenceThresholdMs:    1000,
    greetingAudioWaitMs:   2000,
    appointmentEndDelayMs: 10000,
    endConversationDelayMs: 3000,
    maxSilenceMs:          25000,

    // GHL / Pipeline (Ajustar con los IDs del CRM de Ícaro Capital)
    pipelineId: '',
    stages: {
        'Agendó cita':        '',
        'No está interesado': '',
        'No atendió':         '',
    },
    tags: {
        'Agendó cita':        ['llamada contestada'],
        'No está interesado': ['no le interesa', 'llamada contestada'],
        'Cortó la llamada':   ['llamada contestada', 'cortó la llamada'],
        'No atendió':         ['llamada no contestada'],
    }
};