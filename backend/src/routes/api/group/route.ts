import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createGroupCart } from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

const CreateGroupSchema = z.object({
  strict_safety: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);
    const { uid } = await requireUserId(req);
    const body = await req.json().catch(() => ({}));
    const parsed = CreateGroupSchema.safeParse(body);
    const cart = await createGroupCart(uid, {
      strictSafety: parsed.success ? parsed.data.strict_safety : true,
    });
    return NextResponse.json(
      {
        ...cart,
        share_url: `/group/${cart.invite_code}`,
      },
      { status: 201 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
