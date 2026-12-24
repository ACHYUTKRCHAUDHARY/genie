import { NextResponse, type NextRequest } from 'next/server';
import { getUsualDishes } from '@twiggy/core';
import { handleRouteError, requireUserId } from '@twiggy/backend';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { uid } = await requireUserId(req);
    const limitParam = Number(req.nextUrl.searchParams.get('limit') ?? '4');
    const limit = Number.isFinite(limitParam) ? limitParam : 4;
    const data = await getUsualDishes(uid, limit);
    return NextResponse.json(data);
  } catch (err) {
    return handleRouteError(err);
  }
}
