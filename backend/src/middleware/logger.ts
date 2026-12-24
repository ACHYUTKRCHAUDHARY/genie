const REDACTED_KEYS = new Set([
  'authorization',
  'password',
  'passwordhash',
  'token',
  'apitoken',
  'sessiontoken',
  'cookie',
  'database_url',
  'llm_api_key',
  'session_secret',
]);

export function redactForLog(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(redactForLog);

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object') {
      out[k] = redactForLog(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

function writeLog(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redactForLog(fields) as Record<string, unknown>),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (event: string, fields?: Record<string, unknown>) => writeLog('debug', event, fields),
  info: (event: string, fields?: Record<string, unknown>) => writeLog('info', event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => writeLog('warn', event, fields),
  error: (event: string, fields?: Record<string, unknown>) => writeLog('error', event, fields),
};
