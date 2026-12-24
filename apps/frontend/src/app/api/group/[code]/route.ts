import { NextResponse, type NextRequest } from 'next/server';
import { getGroupCart } from '@twiggy/core';
import { handleRouteError, requireUserId } from '@twiggy/backend';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  try {
    const { uid } = await requireUserId(req);
    const { code } = await context.params;
    const cart = await getGroupCart(code);
    return NextResponse.json({
      ...cart,
      is_host: cart.host_user_id === uid,
      current_user_id: uid,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
