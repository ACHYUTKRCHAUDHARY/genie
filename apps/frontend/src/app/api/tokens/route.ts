import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createApiToken, listApiTokens } from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

const CreateTokenSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const { uid } = await requireUserId(req);
    const tokens = await listApiTokens(uid);
    return NextResponse.json({
      tokens: tokens.map((t) => ({
        tokenHash: t.tokenHash,
        label: t.label ?? null,
        createdAt: t.createdAt.toISOString(),
        expiresAt: t.expiresAt.toISOString(),
        revokedAt: t.revokedAt ? t.revokedAt.toISOString() : null,
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);
    const { uid } = await requireUserId(req);
    const body = await req.json().catch(() => ({}));
    const parsed = CreateTokenSchema.safeParse(body);
    const created = await createApiToken(uid, {
      label: parsed.success ? parsed.data.label : undefined,
    });
    return NextResponse.json(
      {
        token: created.token,
        tokenHash: created.tokenHash,
        expiresAt: created.expiresAt.toISOString(),
        label: created.label ?? null,
      },
      { status: 201 },
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
