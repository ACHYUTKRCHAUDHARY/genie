import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { placeOrder } from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

const PlaceSchema = z.object({
  confirmation_id: z.string().min(1),
  acknowledge_high_value: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);
    const { uid } = await requireUserId(req);
    const body = await req.json().catch(() => null);
    const parsed = PlaceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: 'confirmation_id is required.',
            hint: 'Call POST /api/orders/preview first.',
          },
        },
        { status: 400 },
      );
    }

    const order = await placeOrder(uid, {
      confirmationId: parsed.data.confirmation_id,
      acknowledgeHighValue: parsed.data.acknowledge_high_value,
    });
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
