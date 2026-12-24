import { NextResponse, type NextRequest } from 'next/server';
import { revokeSessionCookie, SESSION_COOKIE_NAME } from '@twiggy/core';
import { assertAllowedOrigin, handleRouteError } from '@twiggy/backend';

export async function DELETE(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    const cookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (cookie) {
      await revokeSessionCookie(cookie).catch(() => {
        // Already invalid/expired — still clear cookie cleanly.
      });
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
