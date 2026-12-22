import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  AppError,
  createSessionCookieFromIdToken,
  getAdminAuth,
  SESSION_COOKIE_MAX_AGE_MS,
  SESSION_COOKIE_NAME,
  SlidingWindowRateLimiter,
  verifySessionCookie,
} from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  getClientIp,
  handleRouteError,
} from '@/lib/http';

const SessionRequestSchema = z.object({
  idToken: z.string().min(10),
});

const loginLimiter = new SlidingWindowRateLimiter(10, 60_000);

export async function POST(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);

    const rl = loginLimiter.check(getClientIp(req));
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many sign-in attempts.',
            hint: `Retry after ${rl.retryAfterSec} seconds.`,
          },
        },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = SessionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        'INVALID_INPUT',
        'A valid Firebase idToken is required.',
        'Sign in with Firebase Auth first.',
        400,
      );
    }

    const session = await createSessionCookieFromIdToken(parsed.data.idToken);
    const res = NextResponse.json({
      uid: session.uid,
      email: session.email,
    });
    res.cookies.set(SESSION_COOKIE_NAME, session.cookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: Math.floor(SESSION_COOKIE_MAX_AGE_MS / 1000),
    });
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    const cookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (cookie) {
      try {
        const { uid } = await verifySessionCookie(cookie);
        await getAdminAuth().revokeRefreshTokens(uid);
      } catch {
        // Already invalid/expired — still clear cookie cleanly.
      }
    }

    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 0,
    });
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}
