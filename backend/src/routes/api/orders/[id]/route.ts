import { NextResponse, type NextRequest } from 'next/server';
import { trackOrder } from '@twiggy/core';
import { handleRouteError, requireUserId } from '@twiggy/backend';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { uid } = await requireUserId(req);
    const { id } = await context.params;
    return NextResponse.json(await trackOrder(uid, id));
  } catch (err) {
    return handleRouteError(err);
  }
}
