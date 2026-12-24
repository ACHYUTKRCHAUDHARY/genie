import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { placeGroupOrder } from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

const PlaceGroupSchema = z.object({
  acknowledge_high_value: z.boolean().optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);
    const { uid } = await requireUserId(req);
    const { code } = await context.params;
    const body = await req.json().catch(() => ({}));
    const parsed = PlaceGroupSchema.safeParse(body);
    const order = await placeGroupOrder(uid, code, {
      acknowledgeHighValue: parsed.success ? parsed.data.acknowledge_high_value : false,
    });
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
