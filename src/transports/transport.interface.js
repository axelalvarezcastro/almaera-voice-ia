/**
 * CONTRATO: Transport
 * Solo mueve audio y señales de control. No sabe nada de IA ni CRM.
 */

export class BaseTransport {
    constructor() {
        this._onAudioCallback = null;
        this._onCloseCallback = null;
        this._onEventCallback = null;
    }

    async start(sessionId)           { throw new Error('start() no implementado'); }
    async stop()                     { throw new Error('stop() no implementado'); }
    sendAudio(base64Chunk)           { throw new Error('sendAudio() no implementado'); }
    sendControl(type, data = {})     { throw new Error('sendControl() no implementado'); }

    /** Formato de audio que este transport usa con OpenAI (g711_ulaw | pcm16). */
    getAudioFormat() { return 'g711_ulaw'; }

    onAudio(cb)  { this._onAudioCallback = cb; }
    onClose(cb)  { this._onCloseCallback = cb; }
    onEvent(cb)  { this._onEventCallback = cb; }

    _emitAudio(base64Chunk)      { if (this._onAudioCallback) this._onAudioCallback(base64Chunk); }
    _emitClose(reason = 'unknown') { if (this._onCloseCallback) this._onCloseCallback(reason); }
    _emitEvent(event, data = {}) { if (this._onEventCallback) this._onEventCallback(event, data); }
}