import { NextResponse, type NextRequest } from 'next/server';
import {
  createEvalUserAndToken,
  SlidingWindowRateLimiter,
} from '@twiggy/core';
import {
  assertJsonContentType,
  getClientIp,
  handleRouteError,
} from '@twiggy/backend';

const evalTokenLimiter = new SlidingWindowRateLimiter(120, 60_000);

/**
 * Fixed contract: POST /api/eval/token
 * Request:  { "diet", "allergens", "city", "budget" }
 * Response: { "token" }
 */
export async function POST(req: NextRequest) {
  try {
    assertJsonContentType(req);

    const rl = evalTokenLimiter.check(getClientIp(req));
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many eval token requests.',
            hint: `Retry after ${rl.retryAfterSec} seconds.`,
          },
        },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      );
    }

    const body = await req.json().catch(() => null);
    const created = await createEvalUserAndToken(body);
    return NextResponse.json({ token: created.token });
  } catch (err) {
    return handleRouteError(err);
  }
}
