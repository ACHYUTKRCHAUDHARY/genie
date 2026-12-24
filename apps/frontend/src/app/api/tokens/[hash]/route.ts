import { NextResponse, type NextRequest } from 'next/server';
import { revokeApiToken } from '@twiggy/core';
import {
  assertAllowedOrigin,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ hash: string }> },
) {
  try {
    assertAllowedOrigin(req);
    const { uid } = await requireUserId(req);
    const { hash } = await context.params;
    await revokeApiToken(uid, hash);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
