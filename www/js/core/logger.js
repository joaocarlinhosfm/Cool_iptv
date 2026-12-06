/**
 * Logger leve em memória VORTA (ring buffer de 120 registos)
 * Substitui blocos catch silenciosos e permite diagnóstico direto no telemóvel e na Android TV.
 */

const MAX_LOGS = 120;
const entries = [];

function formatErr(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  return err.message || String(err);
}

function pushEntry(level, scope, message) {
  const now = new Date();
  const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  const item = { ts, level, scope: String(scope || 'app'), message: formatErr(message) };
  entries.push(item);
  if (entries.length > MAX_LOGS) {
    entries.shift();
  }
  if (level === 'ERR') {
    console.error(`[VORTA:${item.scope}]`, item.message);
  } else if (level === 'WARN') {
    console.warn(`[VORTA:${item.scope}]`, item.message);
  }
}

export function logInfo(scope, message) {
  pushEntry('INFO', scope, message);
}

export function logWarn(scope, errOrMsg) {
  pushEntry('WARN', scope, errOrMsg);
}

export function logError(scope, errOrMsg) {
  pushEntry('ERR', scope, errOrMsg);
}

export function getLogs() {
  return entries.slice().reverse();
}

export function clearLogs() {
  entries.length = 0;
}

export function formatLogsText() {
  if (entries.length === 0) return 'Sem erros ou avisos registados nesta sessão.';
  return entries
    .slice()
    .reverse()
    .map((e) => `[${e.ts}] ${e.level} (${e.scope}): ${e.message}`)
    .join('\n');
}
