/**
 * CONTRATO: Agent
 * Toda la lógica de IA vive acá. No sabe nada de Twilio ni de CRM directamente.
 *
 * Eventos emitidos:
 *   'audio_out'   → (base64Chunk) - audio para el usuario
 *   'transcript'  → ({ role, text }) - texto transcripto
 *   'ui_event'    → ({ type, ...data }) - eventos para el monitor/browser
 *   'call_ended'  → ({ category, transcript }) - la llamada terminó
 *   'control'     → ({ type, data? }) - señal para el transport
 */

import { EventEmitter } from 'events';

export class BaseAgent extends EventEmitter {
    constructor(config = {}) {
        super();
        this.config = config;
        this.sessionId = null;
        this.contactData = null;
        this.integration = null;
        this.enrichedData = {};

        this.config.voicemailPatterns = [
            /buzón/i, /voicemail/i, /answering machine/i,
            /accedido al buzón/i, /dej[ae]\s+(tu|su|un)\s+mensaje/i,
            /después del tono/i, /grabación/i, /pulse|presione/i,
            /no puedo atender/i, /comunic(aré|o)\s+contigo/i,
            /en cuanto pueda/i, /en breve/i, /grab[ae]rlo/i,
            /para\s+grab[ae]r/i, /despu[eé]s\s+del?\s+(tono|se[nñ]al)\s+grab[ae]/i,
            /pronto\s+(te|le)/i, /perm[aá]nec[ae]\s+en\s+la\s+l[ií]nea/i,
            /dej[ae][s]?\s+(tu|su)\s+(nombre|n[uú]mero|mensaje|motivo)/i,
            /(esta|esa)\s+persona\s+no\s+(est[áa]|se\s+encuentra)\s+disponible/i,
            /grab[ue][e]?\s+su\s+mensaje/i, /marqu[e]?\s+(la\s+)?(tecla\s+)?(gato|#|numeral)/i,
        ]
    }



    async start(context) { throw new Error('start() no implementado'); }
    async stop() { throw new Error('stop() no implementado'); }
    receiveAudio(base64Chunk) { throw new Error('receiveAudio() no implementado'); }
    handleTransportEvent(event, data = {}) { throw new Error('handleTransportEvent() no implementado'); }

    setIntegration(integration) { this.integration = integration; }
    setEnrichedData(data) { this.enrichedData = data; }
}