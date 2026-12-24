import { NextResponse, type NextRequest } from 'next/server';
import {
  AppError,
  isAppError,
  SESSION_COOKIE_NAME,
  verifyBearerToken,
  verifySessionCookie,
} from '@twiggy/core';
import { logger } from './middleware/logger';
import { SECURITY_HEADERS } from './middleware/security';

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  }
  return '127.0.0.1';
}

export function assertAllowedOrigin(req: NextRequest): void {
  const origin = req.headers.get('origin');
  if (!origin) return; // Non-browser clients (curl, MCP, tests) omit Origin.

  const allowed = new Set<string>();
  const appUrl = process.env.APP_URL;
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed env value here; startup validation checks it in prod.
    }
  }
  allowed.add(req.nextUrl.origin);

  if (!allowed.has(origin)) {
    throw new AppError(
      'UNAUTHORIZED',
      'Cross-origin request denied.',
      'Send requests from the Twiggy web app.',
      403,
    );
  }
}

export function assertJsonContentType(req: NextRequest): void {
  const ct = req.headers.get('content-type') ?? '';
  if (!ct.toLowerCase().includes('application/json')) {
    throw new AppError(
      'INVALID_INPUT',
      'Content-Type must be application/json.',
      'Set the Content-Type header to application/json.',
      400,
    );
  }
}

export async function requireUserId(
  req: NextRequest,
): Promise<{ uid: string; via: 'bearer' | 'cookie' }> {
  const authHeader = req.headers.get('authorization');
  if (authHeader) {
    const verified = await verifyBearerToken(authHeader);
    return { uid: verified.uid, via: 'bearer' };
  }

  const cookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const verified = await verifySessionCookie(cookie);
  return { uid: verified.uid, via: 'cookie' };
}

export function handleRouteError(err: unknown): NextResponse {
  if (isAppError(err)) {
    const headers: Record<string, string> = { ...SECURITY_HEADERS };
    if (err.statusCode === 401) {
      headers['WWW-Authenticate'] = 'Bearer';
    }
    return NextResponse.json(err.toJSON(), { status: err.statusCode, headers });
  }

  logger.error('unhandled_api_error', {
    message: err instanceof Error ? err.message : 'unknown',
  });
  return NextResponse.json(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong.',
        hint: 'Please try again.',
      },
    },
    { status: 500, headers: { ...SECURITY_HEADERS } },
  );
}
