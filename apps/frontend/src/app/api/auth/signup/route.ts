import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  AppError,
  SESSION_COOKIE_MAX_AGE_MS,
  SESSION_COOKIE_NAME,
  signUpWithPassword,
  SlidingWindowRateLimiter,
} from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  getClientIp,
  handleRouteError,
} from '@twiggy/backend';

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

const signupLimiter = new SlidingWindowRateLimiter(10, 60_000);

export async function POST(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);

    const rl = signupLimiter.check(getClientIp(req));
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many sign-up attempts.',
            hint: `Retry after ${rl.retryAfterSec} seconds.`,
          },
        },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = SignupSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        'INVALID_INPUT',
        parsed.error.issues[0]?.message ?? 'Valid email and password (min 8 chars) are required.',
        'Check your email and password and try again.',
        400,
      );
    }

    const result = await signUpWithPassword(parsed.data.email, parsed.data.password);
    const res = NextResponse.json(
      { uid: result.uid, email: result.email },
      { status: 201 },
    );
    res.cookies.set(SESSION_COOKIE_NAME, result.sessionToken, {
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
