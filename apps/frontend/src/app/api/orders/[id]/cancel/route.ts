import { NextResponse, type NextRequest } from 'next/server';
import { cancelOrder } from '@twiggy/core';
import { assertAllowedOrigin, handleRouteError, requireUserId } from '@twiggy/backend';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertAllowedOrigin(req);
    const { uid } = await requireUserId(req);
    const { id } = await context.params;
    return NextResponse.json(await cancelOrder(uid, id));
  } catch (err) {
    return handleRouteError(err);
  }
}
