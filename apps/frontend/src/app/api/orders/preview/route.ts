import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { DIETS, previewOrder } from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

const PreviewSchema = z.object({
  max_total: z.number().int().positive().optional(),
  max_eta_min: z.number().int().positive().optional(),
  diet: z.enum(DIETS).optional(),
  exclude_allergens: z.array(z.string().min(1)).optional(),
});

export async function POST(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);
    const { uid } = await requireUserId(req);
    const body = await req.json().catch(() => ({}));
    const parsed = PreviewSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: parsed.error.issues[0]?.message ?? 'Invalid preview request.',
            hint: 'Check optional max_total and max_eta_min values.',
          },
        },
        { status: 400 },
      );
    }

    const result = await previewOrder(uid, {
      maxTotal: parsed.data.max_total,
      maxEtaMin: parsed.data.max_eta_min,
      diet: parsed.data.diet,
      excludeAllergens: parsed.data.exclude_allergens,
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
