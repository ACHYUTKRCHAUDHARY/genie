import { NextResponse, type NextRequest } from 'next/server';
import { clearCart, viewCart } from '@twiggy/core';
import { assertAllowedOrigin, handleRouteError, requireUserId } from '@twiggy/backend';

export async function GET(req: NextRequest) {
  try {
    const { uid } = await requireUserId(req);
    return NextResponse.json(await viewCart(uid));
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    const { uid } = await requireUserId(req);
    return NextResponse.json(await clearCart(uid));
  } catch (err) {
    return handleRouteError(err);
  }
}
