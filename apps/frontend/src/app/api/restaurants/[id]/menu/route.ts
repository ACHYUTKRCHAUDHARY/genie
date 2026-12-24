import { NextResponse, type NextRequest } from 'next/server';
import { getMenu } from '@twiggy/core';
import { handleRouteError, requireUserId } from '@twiggy/backend';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { uid } = await requireUserId(req);
    const { id } = await context.params;
    const result = await getMenu(uid, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
