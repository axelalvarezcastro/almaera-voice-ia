# Voice-AI Platform — Instrucciones para Claude Code

## Contexto del proyecto

Sistema modular de llamadas con IA. Stack: Node.js + Fastify + Twilio + OpenAI Realtime API + GoHighLevel (GHL).

---

## Arquitectura — NUNCA violar esto

El proyecto tiene 3 capas que se comunican **solo a través de contratos definidos**.
Ninguna capa importa directamente a otra capa. Solo el Orchestrator las conecta.

```
Transport  ←→  Orchestrator  ←→  Agent  ←→  Integration
```

### Las capas

| Capa | Carpeta | Responsabilidad | NO puede hacer |
|------|---------|----------------|----------------|
| **Transport** | `src/transports/` | Mover audio. Hablar con Twilio/browser | Importar agents, integrations, ni OpenAI |
| **Agent** | `src/agents/` | Lógica de IA, prompts, tools, OpenAI | Importar transports, GHL, Twilio directamente |
| **Integration** | `src/integrations/` | Hablar con CRM, calendarios | Importar transports, agents, OpenAI |
| **Orchestrator** | `src/core/orchestrator.js` | Conectar las 3 capas | Tener lógica de negocio propia |
| **Server** | `src/server/index.js` | Rutas HTTP/WS únicamente | Tener lógica de negocio, importar GHL/OpenAI directo |

### Reglas de importación — estrictas

```
✅ PERMITIDO
  transport.js  → transport.interface.js, shared/
  agent/index.js → agent.interface.js, shared/, sus propios archivos internos
  integration.js → integration.interface.js, shared/
  orchestrator.js → session.manager.js, shared/, transports/, agents/, integrations/
  server/index.js → orchestrator.js, session.manager.js, transports/ (solo clases), agents/ (solo clases), integrations/ (solo clases), shared/

❌ PROHIBIDO — si lo hacés, estás rompiendo la arquitectura
  transport.js  → agents/ o integrations/ o ghl.js o openai
  agent/index.js → transports/ o ghl.js o twilio
  integration.js → transports/ o agents/ o openai
  server/index.js → openai directo o ghl directo (con lógica)
```

---

## Estructura de carpetas

```
src/
  shared/
    logger.js           ← logger centralizado, NO modificar la interfaz pública
    slot-helpers.js     ← funciones puras de slots, sin efectos secundarios
  transports/
    transport.interface.js   ← contrato base, NO agregar métodos sin actualizar todas las implementaciones
    twilio.transport.js
    web.transport.js
    [nuevo].transport.js     ← para agregar un nuevo transport
  agents/
    agent.interface.js       ← contrato base
    isabelle-urbanopark/     ← un agente = una carpeta
      index.js               ← clase principal, extiende BaseAgent
      config.js              ← TODO lo específico del proyecto (IDs, patrones, timings)
      prompts.js             ← system prompt y mensajes
      tools.js               ← definición de tools para OpenAI
    [nuevo-proyecto]/        ← para un nuevo cliente/objetivo
  integrations/
    integration.interface.js
    ghl.integration.js
    mock.integration.js
    [nuevo].integration.js
  core/
    session.manager.js
    orchestrator.js
  server/
    index.js
```

---

## Contratos — no cambiar la firma sin actualizar TODAS las implementaciones

### BaseTransport (transport.interface.js)
```js
async start(sessionId)          // inicia el transport (ej: llama al número)
async stop()                    // cierra todo limpio
sendAudio(base64Chunk)          // envía audio al usuario
sendControl(type, data)         // type: 'interrupt'|'interrupt_hard'|'end_call'|'pause_timer'|'resume_timer'
onAudio(callback)               // registra cb para audio entrante del usuario
onClose(callback)               // registra cb para cuando se cierra la conexión
onEvent(callback)               // registra cb para eventos del transport
```

### BaseAgent (agent.interface.js)
```js
async start({ contactData, sessionId, prewarmedWs })
async stop()
receiveAudio(base64Chunk)
handleTransportEvent(event, data)
setIntegration(integration)
setEnrichedData(enrichedData)
// Emite: 'audio_out', 'transcript', 'ui_event', 'call_ended', 'control'
```

### BaseIntegration (integration.interface.js)
```js
async prefetch(contactData)                          // antes de la llamada
async getFreeSlots(calendarId, startDate, endDate)   // durante la llamada
async bookAppointment(calendarId, contactData, slot) // durante la llamada
async onCallEnded({ contactId, category, transcript, contactData }) // post-llamada
```

---

## Cómo agregar cosas nuevas

### Nuevo transport (ej: WhatsApp, SIP, archivo de audio)
1. Crear `src/transports/whatsapp.transport.js`
2. `export class WhatsappTransport extends BaseTransport`
3. Implementar TODOS los métodos del contrato
4. En `server/index.js`: `new WhatsappTransport({ ... })` donde hoy dice `new TwilioTransport`
5. **No tocar** ningún otro archivo

### Nuevo agente / proyecto
1. Crear carpeta `src/agents/nuevo-proyecto/`
2. Crear `index.js` (extiende BaseAgent), `config.js`, `prompts.js`, `tools.js`
3. En `server/index.js`: `new NuevoAgent()` donde hoy dice `new IsabelleAgent()`
4. **No tocar** transports ni integrations

### Nueva integration (ej: HubSpot, Salesforce)
1. Crear `src/integrations/hubspot.integration.js`
2. `export class HubspotIntegration extends BaseIntegration`
3. Implementar TODOS los métodos del contrato
4. En `server/index.js`: `new HubspotIntegration({ ... })` donde hoy dice `new GhlIntegration`
5. **No tocar** transports ni agents

---

## Archivos con restricciones especiales

### `src/shared/logger.js`
- NO cambiar la firma de las funciones exportadas (otros módulos dependen de ellas)
- Solo agregar funciones nuevas al final
- Funciones existentes: `callStarted`, `callEnded`, `logAtempo`, `logBridge`, `logCallStatus`, `logGHL`, `logIsabelle`, `logUsuario`, `logTool`, `logToolResult`, `logError`, `logWarn`, `logSuccess`, `logInfo`

### `src/shared/slot-helpers.js`
- Funciones PURAS — sin fetch, sin efectos secundarios, sin imports externos
- Si necesitás lógica de slots, va acá, no en el agent

### `src/core/orchestrator.js`
- Es el ÚNICO lugar donde las 3 capas se conocen
- No agregar lógica de negocio acá (nada de prompts, nada de formato de notas)
- Si algo necesita saber de las 3 capas a la vez, va en el Orchestrator
- Si solo necesita saber de una capa, va en esa capa

### `src/server/index.js`
- SOLO rutas HTTP y WebSocket
- Toda la lógica va en el Orchestrator o en las capas
- Las rutas solo deben: parsear request → llamar orchestrator → devolver respuesta

### `src/agents/isabelle-urbanopark/config.js`
- TODO lo hardcodeado del proyecto va acá: IDs de GHL, timings, patrones de voicemail
- Si encontrás un valor hardcodeado en otro archivo del agent, moverlo a config.js
- El agent lee config con `import { config } from './config.js'`

---

## Convenciones de código

### Nomenclatura
```
Clases:     PascalCase     → IsabelleAgent, TwilioTransport, GhlIntegration
Archivos:   kebab-case     → twilio.transport.js, ghl.integration.js
Instancias: camelCase      → const transport = new TwilioTransport()
Eventos:    snake_case     → 'audio_out', 'call_ended', 'ui_event'
```

### Manejo de errores
- Todos los métodos async de las capas deben tener try/catch
- Usar `logger.logError(mensaje, error, sessionId)` — nunca `console.error` directo en módulos nuevos
- Las integraciones NO deben tirar errores que corten la llamada — loggear y continuar

### Logging
- Usar siempre el logger centralizado: `import * as logger from '../../shared/logger.js'`
- Incluir siempre `sessionId` como tercer parámetro cuando está disponible
- El server puede usar `console.log` para arranque/configuración

### Audio
- Formato de audio entre Transport y Agent: **base64 mulaw 8kHz** (g711_ulaw)
- El transport NO convierte el audio — lo pasa tal cual a OpenAI
- El agent NO sabe el formato raw — recibe y envía base64

---

## Flujo completo de una llamada — para referencia

```
1. POST /atempo-call
      ↓
2. server/index.js → orchestrator.startSession(sessionId, contactData, { transport, agent, integration })
      ↓
3. integration.prefetch(contactData)          → enrichedData (slots)
      ↓
4. agent.prewarm(contactData)                 → prewarmedWs (en background)
      ↓
5. transport.start(sessionId)                 → llama al número con Twilio
      ↓
6. Twilio contesta → POST /atempo-incoming    → TwiML dirige a /atempo-media-stream
      ↓
7. WS /atempo-media-stream → orchestrator.handleTwilioMediaStream(ws)
      ↓
8. _connectTransportToAgent(session)          → bindea los eventos entre capas
      ↓
9. agent.start({ contactData, sessionId, prewarmedWs })
      ↓
10. LOOP:
    transport recibe audio → agent.receiveAudio()
    agent emite 'audio_out' → transport.sendAudio()
    agent emite 'control' → transport.sendControl()
      ↓
11. agent emite 'call_ended' → orchestrator llama integration.onCallEnded()
      ↓
12. transport.stop() → sessionManager.destroy(sessionId)
```

---

## Lo que NO hacer — lista rápida

- ❌ No importar `ghl.js` o cualquier servicio externo directamente desde el agent
- ❌ No importar `twilio` directamente desde el agent o integration
- ❌ No agregar lógica de prompts en el orchestrator o el server
- ❌ No hardcodear IDs de GHL, pipeline IDs, calendar IDs fuera de `config.js`
- ❌ No crear archivos fuera de la estructura definida sin documentar por qué
- ❌ No modificar los contratos (interfaces) sin actualizar TODAS las implementaciones
- ❌ No usar `console.log` directamente en módulos de capas — usar el logger
- ❌ No mezclar lógica de dos proyectos distintos en el mismo agent
- ❌ No guardar estado de sesión fuera del `SessionManager`

---

## Variables de entorno requeridas

```
OPENAI_API_KEY
OPENAI_REALTIME_MODEL     # gpt-realtime-mini-2025-12-15
TWILIO_ACCOUNT_SID
TWILIO_AUTH_TOKEN
TWILIO_PHONE_NUMBER
SERVER_URL                # URL pública del servidor (ngrok en dev)
GHL_API_KEY
GHL_LOCATION_ID
GHL_CALENDAR_ID
PORT                      # default 5050
```

Archivo de env según NODE_ENV: `.env.develop` o `.env.production`