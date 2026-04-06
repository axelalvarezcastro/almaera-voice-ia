/**
 * Sistema de logging centralizado para Voice-IA
 */

const colors = {
    reset: '\x1b[0m', bright: '\x1b[1m', dim: '\x1b[2m',
    cyan: '\x1b[36m', green: '\x1b[32m', yellow: '\x1b[33m',
    red: '\x1b[31m', blue: '\x1b[34m', magenta: '\x1b[35m',
};

const SESSION_ID_LENGTH = 8;

function getTimestamp() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}.${String(now.getMilliseconds()).padStart(3,'0')}`;
}

function formatSessionId(sessionId) {
    if (!sessionId) return '';
    return `[${sessionId.slice(0, SESSION_ID_LENGTH)}...]`;
}

function createLogPrefix(module, sessionId = null) {
    const timestamp = `${colors.dim}[${getTimestamp()}]${colors.reset}`;
    const session = sessionId ? ` ${colors.dim}${formatSessionId(sessionId)}${colors.reset}` : '';
    const moduleTag = `${colors.cyan}[${module}]${colors.reset}`;
    return `${timestamp}${session} ${moduleTag}`;
}

export function callStarted(contactName, phone, sessionId) {
    console.log('\n');
    console.log(colors.bright + colors.green + '╔════════════════════════════════════════════════════════════════╗' + colors.reset);
    console.log(colors.bright + colors.green + '║' + colors.reset + ' 📞 LLAMADA INICIADA');
    console.log(colors.bright + colors.green + '║' + colors.reset + ` Contacto: ${colors.bright}${contactName}${colors.reset}`);
    console.log(colors.bright + colors.green + '║' + colors.reset + ` Teléfono: ${phone}`);
    console.log(colors.bright + colors.green + '║' + colors.reset + ` Sesión: ${colors.cyan}${sessionId}${colors.reset}`);
    console.log(colors.bright + colors.green + '║' + colors.reset + ` Hora: ${colors.dim}${getTimestamp()}${colors.reset}`);
    console.log(colors.bright + colors.green + '╚════════════════════════════════════════════════════════════════╝' + colors.reset);
    console.log('');
}

export function callEnded(contactName, sessionId, duration, category, appointmentBooked = false) {
    console.log('\n');
    console.log(colors.bright + colors.red + '╔════════════════════════════════════════════════════════════════╗' + colors.reset);
    console.log(colors.bright + colors.red + '║' + colors.reset + ' 🏁 LLAMADA FINALIZADA');
    console.log(colors.bright + colors.red + '║' + colors.reset + ` Contacto: ${colors.bright}${contactName}${colors.reset}`);
    console.log(colors.bright + colors.red + '║' + colors.reset + ` Sesión: ${colors.cyan}${sessionId.slice(0, SESSION_ID_LENGTH)}...${colors.reset}`);
    console.log(colors.bright + colors.red + '║' + colors.reset + ` Categoría: ${getCategoryColor(category)}${category}${colors.reset}`);
    if (appointmentBooked) console.log(colors.bright + colors.red + '║' + colors.reset + ` Resultado: ${colors.bright}${colors.green}✅ CITA AGENDADA${colors.reset}`);
    if (duration) console.log(colors.bright + colors.red + '║' + colors.reset + ` Duración: ${duration}`);
    console.log(colors.bright + colors.red + '║' + colors.reset + ` Hora: ${colors.dim}${getTimestamp()}${colors.reset}`);
    console.log(colors.bright + colors.red + '╚════════════════════════════════════════════════════════════════╝' + colors.reset);
    console.log('');
}

function getCategoryColor(category) {
    switch (category) {
        case 'Agendó cita': return colors.green;
        case 'No está interesado': return colors.yellow;
        case 'Cortó la llamada': return colors.red;
        case 'No atendió': return colors.dim;
        default: return colors.reset;
    }
}

export function logAtempo(message, sessionId = null, emoji = '📞') {
    console.log(`${createLogPrefix('Atempo', sessionId)} ${emoji} ${message}`);
}
export function logBridge(message, sessionId = null, emoji = '🌉') {
    console.log(`${createLogPrefix('Bridge', sessionId)} ${emoji} ${message}`);
}
export function logCallStatus(message, sessionId = null, emoji = '📊') {
    console.log(`${createLogPrefix('CallStatus', sessionId)} ${emoji} ${message}`);
}
export function logGHL(message, emoji = '📲') {
    console.log(`${createLogPrefix('GHL')} ${emoji} ${message}`);
}
export function logIsabelle(text, timestamp = null, sessionId = null) {
    const prefix = createLogPrefix('Isabelle', sessionId);
    const timeInfo = timestamp ? ` ${colors.dim}(+${timestamp}ms)${colors.reset}` : '';
    console.log(`${prefix} ${colors.magenta}🤖 "${text}"${colors.reset}${timeInfo}`);
}
export function logUsuario(text, duration = null, timestamp = null, sessionId = null) {
    const prefix = createLogPrefix('Usuario', sessionId);
    const durationInfo = duration ? ` — duración: ${duration}ms` : '';
    const timeInfo = timestamp ? ` ${colors.dim}(+${timestamp}ms desde fin de habla)${colors.reset}` : '';
    console.log(`${prefix} ${colors.blue}🎤 "${text}"${colors.reset}${durationInfo}${timeInfo}`);
}
export function logTool(toolName, args, sessionId = null) {
    const prefix = createLogPrefix('Tool', sessionId);
    const argsStr = JSON.stringify(args, null, 2).split('\n').join('\n  ');
    console.log(`${prefix} 🔧 ${colors.yellow}${toolName}${colors.reset}(${argsStr})`);
}
export function logToolResult(toolName, result, duration = null, sessionId = null) {
    const prefix = createLogPrefix('Tool', sessionId);
    const durationInfo = duration ? ` (${duration}ms)` : '';
    console.log(`${prefix} ✅ ${colors.yellow}${toolName}${colors.reset}${durationInfo}: ${result}`);
}
export function logError(message, error = null, sessionId = null) {
    const prefix = createLogPrefix('ERROR', sessionId);
    console.error(`${prefix} ${colors.red}${message}${colors.reset}`);
    if (error) console.error(`${colors.red}  → ${error.message}${colors.reset}`);
}
export function logWarn(message, sessionId = null) {
    console.warn(`${createLogPrefix('WARN', sessionId)} ${colors.yellow}⚠️ ${message}${colors.reset}`);
}
export function logSuccess(message, sessionId = null) {
    console.log(`${createLogPrefix('SUCCESS', sessionId)} ${colors.green}✅ ${message}${colors.reset}`);
}
export function logInfo(message, sessionId = null) {
    console.log(`${createLogPrefix('INFO', sessionId)} ${colors.blue}ℹ️ ${message}${colors.reset}`);
}
export function logStreamEvent(event, data = null, sessionId = null) {
    const prefix = createLogPrefix('Stream', sessionId);
    if (data) console.log(`${prefix} 🎵 ${colors.cyan}${event}${colors.reset}: ${JSON.stringify(data)}`);
    else console.log(`${prefix} 🎵 ${colors.cyan}${event}${colors.reset}`);
}
export function logSeparator(sessionId = null) {
    const separator = '─'.repeat(70);
    console.log(sessionId ? `${colors.dim}${separator}${colors.reset}` : `\n${colors.dim}${separator}${colors.reset}\n`);
}
export function logSection(title, sessionId = null) {
    console.log(`\n${createLogPrefix('Section', sessionId)} ${colors.bright}═══ ${title} ═══${colors.reset}`);
}