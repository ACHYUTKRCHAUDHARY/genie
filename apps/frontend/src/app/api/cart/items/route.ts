import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { addToCart, DIETS } from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

const AddCartItemSchema = z.object({
  dish_id: z.string().min(1),
  quantity: z.number().int().min(0).max(20),
  mode: z.enum(['add', 'set']).optional(),
  replace_cart: z.boolean().optional(),
  diet: z.enum(DIETS).optional(),
  exclude_allergens: z.array(z.string().min(1)).optional(),
});

export async function POST(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);
    const { uid } = await requireUserId(req);
    const body = await req.json().catch(() => null);
    const parsed = AddCartItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: parsed.error.issues[0]?.message ?? 'Invalid cart item payload.',
            hint: 'Provide dish_id and quantity (0 to 20).',
          },
        },
        { status: 400 },
      );
    }

    const cart = await addToCart(uid, {
      dishId: parsed.data.dish_id,
      quantity: parsed.data.quantity,
      mode: parsed.data.mode,
      replaceCart: parsed.data.replace_cart,
      diet: parsed.data.diet,
      excludeAllergens: parsed.data.exclude_allergens,
    });
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}
