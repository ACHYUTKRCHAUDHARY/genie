import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { addGroupCartItem, AppError } from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

const AddGroupItemSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0).max(20),
  mode: z.enum(['add', 'set']).optional(),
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
    const body = await req.json().catch(() => null);
    const parsed = AddGroupItemSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        'INVALID_INPUT',
        parsed.error.issues[0]?.message ?? 'Invalid dish_id or quantity.',
        'Provide {"dish_id":"...","quantity":1}.',
        400,
      );
    }
    const cart = await addGroupCartItem(uid, code, {
      dishId: parsed.data.dish_id,
      quantity: parsed.data.quantity,
      mode: parsed.data.mode,
    });
    return NextResponse.json({
      ...cart,
      is_host: cart.host_user_id === uid,
      current_user_id: uid,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
