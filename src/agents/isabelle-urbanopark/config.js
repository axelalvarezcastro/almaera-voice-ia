/**
 * CONFIG: Isabelle — Urbano Park
 * Todo lo específico del proyecto/cliente vive acá.
 */

export const config = {
    // OpenAI
    model:             process.env.OPENAI_REALTIME_MODEL || 'gpt-realtime-mini-2025-12-15',
    voice:             'shimmer',
    inputAudioFormat:  'g711_ulaw',
    outputAudioFormat: 'g711_ulaw',
    language:          'es',
    temperature:       0.6,
    vadThreshold:      0.3,
    vadPrefixPaddingMs: 100,
    vadSilenceDurationMs: 500,

    // Comportamiento de la llamada
    silenceThresholdMs:    1000,   // ms sin audio del usuario para forzar commit
    greetingAudioWaitMs:   2000,   // ms a esperar antes de aceptar audio (post-greeting)
    appointmentEndDelayMs: 10000,  // ms antes de terminar tras agendar
    endConversationDelayMs: 3000,  // ms antes de terminar tras end_conversation
    maxSilenceMs:          25000,  // ms de silencio del usuario para terminar

    // GHL / Pipeline
    pipelineId: 'zTCD2XsyVB0960QNwqMr',
    stages: {
        'Agendó cita':        '2979a166-dad9-4a48-9985-0309b6f12624',
        'No está interesado': '058494af-3e34-4892-87e8-bde4a1642675',
        'No atendió':         'd18f0ceb-a9f3-4cf2-a3b1-bedda66bf2cb',
    },
    tags: {
        'Agendó cita':        ['llamada contestada'],
        'No está interesado': ['no le interesa', 'llamada contestada'],
        'Cortó la llamada':   ['llamada contestada', 'cortó la llamada'],
        'No atendió':         ['llamada no contestada'],
    }
};