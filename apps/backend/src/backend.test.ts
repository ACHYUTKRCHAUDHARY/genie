import { describe, expect, it } from 'vitest';
import { loadBackendEnv } from './config/env';
import { redactForLog } from './middleware/logger';
import { applySecurityHeaders, resolveRequestId } from './middleware/security';

describe('backend industry-standard middleware & config', () => {
  it('validates backend environment variables with safe defaults', () => {
    const env = loadBackendEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.BACKEND_PORT).toBe(4000);
    expect(env.SIM_SPEED).toBe(1);
    expect(() => loadBackendEnv({ APP_URL: 'not-a-url' })).toThrow(/Invalid backend environment/);
    expect(() => loadBackendEnv({ SIM_SPEED: '-5' })).toThrow(/Invalid backend environment/);
  });

  it('redacts sensitive keys from structured logs recursively', () => {
    const clean = redactForLog({
      event: 'auth_attempt',
      password: 'secret-password',
      nested: {
        authorization: 'Bearer twg_123',
        database_url: 'postgresql://secret',
        ok: true,
      },
    }) as Record<string, unknown>;

    expect(clean.password).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).authorization).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).database_url).toBe('[REDACTED]');
    expect((clean.nested as Record<string, unknown>).ok).toBe(true);
  });

  it('applies standard security headers and validates x-request-id', () => {
    const validReqId = resolveRequestId(new Headers({ 'x-request-id': 'req_abc-123' }));
    expect(validReqId).toBe('req_abc-123');

    const unsafeReqId = resolveRequestId(new Headers({ 'x-request-id': 'bad value/with spaces!' }));
    expect(unsafeReqId).not.toBe('bad value/with spaces!');
    expect(unsafeReqId).toMatch(/^[a-zA-Z0-9._-]{1,64}$/);

    const headers = applySecurityHeaders(new Headers(), validReqId);
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('cache-control')).toBe('no-store');
    expect(headers.get('x-request-id')).toBe('req_abc-123');
  });
});
