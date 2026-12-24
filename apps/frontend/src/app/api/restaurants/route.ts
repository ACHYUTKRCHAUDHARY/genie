import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { DIETS, searchRestaurants } from '@twiggy/core';
import { handleRouteError, requireUserId } from '@twiggy/backend';

const SearchQuerySchema = z.object({
  query: z.string().max(100).optional(),
  cuisine: z.string().max(60).optional(),
  veg: z.enum(['true', 'false']).optional(),
  max_price: z.coerce.number().int().positive().optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(),
  max_eta_min: z.coerce.number().int().positive().optional(),
  spice_level: z.coerce.number().int().min(0).max(5).optional(),
  limit: z.coerce.number().int().min(1).max(10).optional(),
  diet: z.enum(DIETS).optional(),
  exclude_allergens: z.string().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { uid } = await requireUserId(req);
    const raw = Object.fromEntries(req.nextUrl.searchParams.entries());
    const parsed = SearchQuerySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: 'INVALID_INPUT',
            message: parsed.error.issues[0]?.message ?? 'Invalid search parameters.',
            hint: 'Check query parameters and try again.',
          },
        },
        { status: 400 },
      );
    }

    const q = parsed.data;
    const result = await searchRestaurants(uid, {
      query: q.query,
      cuisine: q.cuisine,
      veg: q.veg === 'true' ? true : q.veg === 'false' ? false : undefined,
      maxPrice: q.max_price,
      minRating: q.min_rating,
      maxEtaMin: q.max_eta_min,
      spiceLevel: q.spice_level,
      limit: q.limit,
      diet: q.diet,
      excludeAllergens: q.exclude_allergens
        ? q.exclude_allergens.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined,
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
