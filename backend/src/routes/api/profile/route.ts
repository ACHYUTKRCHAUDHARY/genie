import { NextResponse, type NextRequest } from 'next/server';
import { getProfile, saveProfile } from '@twiggy/core';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@twiggy/backend';

export async function GET(req: NextRequest) {
  try {
    const { uid } = await requireUserId(req);
    const profile = await getProfile(uid);
    return NextResponse.json({ profile });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);
    const { uid } = await requireUserId(req);
    const body = await req.json().catch(() => null);
    const profile = await saveProfile(uid, body as Parameters<typeof saveProfile>[1]);
    return NextResponse.json({ profile });
  } catch (err) {
    return handleRouteError(err);
  }
}
