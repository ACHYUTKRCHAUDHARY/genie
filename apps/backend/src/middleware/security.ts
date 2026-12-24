import { randomUUID } from 'node:crypto';

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-XSS-Protection': '0',
  'Cache-Control': 'no-store',
};

export function resolveRequestId(headers: Headers): string {
  const incoming = headers.get('x-request-id')?.trim();
  if (incoming && /^[a-zA-Z0-9._-]{1,64}$/.test(incoming)) {
    return incoming;
  }
  return randomUUID();
}

export function applySecurityHeaders(headers: Headers, requestId?: string): Headers {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  if (requestId) {
    headers.set('x-request-id', requestId);
  }
  return headers;
}
