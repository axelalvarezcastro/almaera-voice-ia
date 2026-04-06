/**
 * SESSION MANAGER
 * Ciclo de vida de las sesiones en memoria. Auto-expiración en 1 hora.
 */

const DEFAULT_TTL_MS = 60 * 60 * 1000;

export class SessionManager {
    constructor() {
        this._sessions = new Map();
    }

    /**
     * Crea una nueva sesión.
     * @param {string} sessionId
     * @param {Object} contactData
     * @param {number} [ttlMs]
     * @returns {Object} session
     */
    create(sessionId, contactData, ttlMs = DEFAULT_TTL_MS) {
        const session = {
            id:          sessionId,
            contactData,
            createdAt:   new Date(),
            transport:   null,   // asignado por el Orchestrator
            agent:       null,   // asignado por el Orchestrator
            integration: null,   // asignado por el Orchestrator
            enrichedData: {},
            status:      'created',  // created | active | ended
            callSid:     null,
            _expiryTimer: null,
        };

        const timer = setTimeout(() => this.destroy(sessionId), ttlMs);
        timer.unref?.(); // No bloquear el proceso
        session._expiryTimer = timer;

        this._sessions.set(sessionId, session);
        return session;
    }

    get(sessionId)  { return this._sessions.get(sessionId); }
    has(sessionId)  { return this._sessions.has(sessionId); }
    count()         { return this._sessions.size; }

    destroy(sessionId) {
        const session = this._sessions.get(sessionId);
        if (!session) return;
        if (session._expiryTimer) clearTimeout(session._expiryTimer);
        this._sessions.delete(sessionId);
    }
}

export const sessionManager = new SessionManager();