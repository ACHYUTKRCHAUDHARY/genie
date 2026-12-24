import { randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { eq } from 'drizzle-orm';
import { normalizeAllergens } from '../allergens';
import { carts, getDb, profiles, sessions, users } from '../db';
import { AppError } from '../errors';
import {
  CITY_CENTRES,
  EvalTokenInputSchema,
  ProfileInputSchema,
  resolveCity,
  type CanonicalAllergen,
  type Diet,
  type ProfileDoc,
  type ProfileInput,
  type SeededCity,
} from '../types';
import { createApiToken, EVAL_TOKEN_TTL_MS, hashToken } from './tokens';

export const SESSION_COOKIE_NAME = '__session';
export const SESSION_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export async function signUpWithPassword(
  rawEmail: string,
  password: string,
  now: Date = new Date(),
): Promise<{ uid: string; email: string; sessionToken: string }> {
  const email = rawEmail.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new AppError('INVALID_INPUT', 'A valid email is required.', 'Check your email address.', 400);
  }
  if (password.length < 8 || password.length > 128) {
    throw new AppError(
      'INVALID_INPUT',
      'Password must be between 8 and 128 characters.',
      'Choose a stronger password.',
      400,
    );
  }

  const db = getDb();
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing) {
    throw new AppError(
      'INVALID_INPUT',
      'Unable to create account with this email.',
      'Try logging in instead.',
      409,
    );
  }

  const uid = `usr_${randomUUID()}`;
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const rawSession = `ses_${randomBytes(32).toString('base64url')}`;
  const sessionHash = hashToken(rawSession);

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: uid,
      email,
      passwordHash,
      isEval: false,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(carts).values({
      id: uid,
      userId: uid,
      restaurantId: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(sessions).values({
      tokenHash: sessionHash,
      userId: uid,
      expiresAt: new Date(now.getTime() + SESSION_COOKIE_MAX_AGE_MS),
      createdAt: now,
    });
  });

  return { uid, email, sessionToken: rawSession };
}

export async function loginWithPassword(
  rawEmail: string,
  password: string,
  now: Date = new Date(),
): Promise<{ uid: string; email: string; sessionToken: string }> {
  const email = rawEmail.trim().toLowerCase();
  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user || !user.passwordHash) {
    throw new AppError('UNAUTHORIZED', 'Invalid email or password.', 'Check your credentials and try again.', 401);
  }

  const ok = await argon2.verify(user.passwordHash, password);
  if (!ok) {
    throw new AppError('UNAUTHORIZED', 'Invalid email or password.', 'Check your credentials and try again.', 401);
  }

  const rawSession = `ses_${randomBytes(32).toString('base64url')}`;
  const sessionHash = hashToken(rawSession);

  await db.insert(sessions).values({
    tokenHash: sessionHash,
    userId: user.id,
    expiresAt: new Date(now.getTime() + SESSION_COOKIE_MAX_AGE_MS),
    createdAt: now,
  });

  return { uid: user.id, email: user.email ?? email, sessionToken: rawSession };
}

export async function verifySessionCookie(
  rawSession: string | undefined,
  now: Date = new Date(),
): Promise<{ uid: string }> {
  if (!rawSession) {
    throw new AppError('UNAUTHORIZED', 'Not signed in.', 'Sign in to continue.', 401);
  }
  const tokenHash = hashToken(rawSession);
  const [row] = await getDb()
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, tokenHash))
    .limit(1);

  if (!row || row.expiresAt.getTime() <= now.getTime()) {
    throw new AppError('UNAUTHORIZED', 'Session is invalid or expired.', 'Sign in again to continue.', 401);
  }
  return { uid: row.userId };
}

export async function revokeSessionCookie(rawSession: string | undefined): Promise<void> {
  if (!rawSession) return;
  const tokenHash = hashToken(rawSession);
  await getDb().delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

const PROFILE_CACHE_TTL_MS = 30_000;
const PROFILE_CACHE_MAX_ENTRIES = 1_000;
const profileCache = new Map<string, { profile: ProfileDoc | null; expiresAtMs: number }>();

function setProfileCache(uid: string, profile: ProfileDoc | null): void {
  const now = Date.now();
  if (profileCache.size >= PROFILE_CACHE_MAX_ENTRIES) {
    for (const [k, v] of profileCache) {
      if (now >= v.expiresAtMs) profileCache.delete(k);
    }
    while (profileCache.size >= PROFILE_CACHE_MAX_ENTRIES) {
      const oldest = profileCache.keys().next().value;
      if (oldest === undefined) break;
      profileCache.delete(oldest);
    }
  }
  profileCache.set(uid, { profile, expiresAtMs: now + PROFILE_CACHE_TTL_MS });
}

export function invalidateProfileCache(uid: string): void {
  profileCache.delete(uid);
}

export async function getProfile(uid: string): Promise<ProfileDoc | null> {
  const cached = profileCache.get(uid);
  if (cached && Date.now() < cached.expiresAtMs) {
    return cached.profile;
  }

  const [row] = await getDb()
    .select()
    .from(profiles)
    .where(eq(profiles.userId, uid))
    .limit(1);
  if (!row) {
    setProfileCache(uid, null);
    return null;
  }

  const doc: ProfileDoc = {
    uid: row.userId,
    diet: row.diet as Diet,
    allergens: row.allergens as CanonicalAllergen[],
    defaultBudget: row.defaultBudget,
    address: row.address,
    city: row.city as SeededCity,
    lat: row.lat,
    lng: row.lng,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  setProfileCache(uid, doc);
  return doc;
}

export async function saveProfile(
  uid: string,
  rawInput: ProfileInput,
  now: Date = new Date(),
): Promise<ProfileDoc> {
  const parsed = ProfileInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      'INVALID_INPUT',
      parsed.error.issues[0]?.message ?? 'Invalid profile data.',
      'Check diet, allergens, budget, city, and address.',
      400,
    );
  }

  const city = resolveCity(parsed.data.city);
  if (!city) {
    throw new AppError(
      'INVALID_INPUT',
      `Unknown city: ${parsed.data.city}.`,
      `Choose one of: ${Object.keys(CITY_CENTRES).join(', ')}.`,
      400,
    );
  }

  const { canonical, unknown } = normalizeAllergens(parsed.data.allergens);
  if (unknown.length > 0) {
    throw new AppError(
      'INVALID_INPUT',
      `Unknown allergen(s): ${unknown.join(', ')}.`,
      'Use recognised allergen names such as peanut, dairy, gluten, tree_nut, shellfish, sesame, soy, or egg.',
      400,
    );
  }

  const centre = CITY_CENTRES[city];
  const lat = parsed.data.lat ?? centre.lat;
  const lng = parsed.data.lng ?? centre.lng;
  const db = getDb();

  let createdAt = now;
  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(profiles)
      .where(eq(profiles.userId, uid))
      .limit(1);

    if (existing) createdAt = existing.createdAt;

    await tx
      .insert(profiles)
      .values({
        userId: uid,
        diet: parsed.data.diet,
        allergens: canonical,
        defaultBudget: parsed.data.defaultBudget,
        address: parsed.data.address,
        city,
        lat,
        lng,
        createdAt,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: profiles.userId,
        set: {
          diet: parsed.data.diet,
          allergens: canonical,
          defaultBudget: parsed.data.defaultBudget,
          address: parsed.data.address,
          city,
          lat,
          lng,
          updatedAt: now,
        },
      });

    // Bump cart version so older confirmation ids become invalid immediately.
    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, uid))
      .limit(1);

    if (cart) {
      await tx
        .update(carts)
        .set({ version: cart.version + 1, updatedAt: now })
        .where(eq(carts.id, cart.id));
    } else {
      await tx.insert(carts).values({
        id: uid,
        userId: uid,
        restaurantId: null,
        version: 2,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  const saved: ProfileDoc = {
    uid,
    diet: parsed.data.diet,
    allergens: canonical,
    defaultBudget: parsed.data.defaultBudget,
    address: parsed.data.address,
    city,
    lat,
    lng,
    createdAt,
    updatedAt: now,
  };
  // Immediately update cache so stricter diet/allergens apply on the very next call.
  setProfileCache(uid, saved);
  return saved;
}

export async function createEvalUserAndToken(
  rawInput: unknown,
  now: Date = new Date(),
): Promise<{ uid: string; token: string; expiresAt: Date }> {
  const parsed = EvalTokenInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      'INVALID_INPUT',
      parsed.error.issues[0]?.message ?? 'Invalid eval token request.',
      'Provide {"diet","allergens","city","budget"}.',
      400,
    );
  }

  const city = resolveCity(parsed.data.city);
  if (!city) {
    throw new AppError(
      'INVALID_INPUT',
      `Unknown city: ${parsed.data.city}.`,
      `Choose one of: ${Object.keys(CITY_CENTRES).join(', ')}.`,
      400,
    );
  }

  const { canonical, unknown } = normalizeAllergens(parsed.data.allergens);
  if (unknown.length > 0) {
    throw new AppError(
      'INVALID_INPUT',
      `Unknown allergen(s): ${unknown.join(', ')}.`,
      'Use recognised allergen names.',
      400,
    );
  }

  const uid = `eval_${randomUUID()}`;
  const centre = CITY_CENTRES[city];
  const db = getDb();

  await db.transaction(async (tx) => {
    await tx.insert(users).values({
      id: uid,
      email: null,
      passwordHash: null,
      isEval: true,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(profiles).values({
      userId: uid,
      diet: parsed.data.diet,
      allergens: canonical,
      defaultBudget: parsed.data.budget,
      address: centre.address,
      city,
      lat: centre.lat,
      lng: centre.lng,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(carts).values({
      id: uid,
      userId: uid,
      restaurantId: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  });

  const created = await createApiToken(uid, {
    ttlMs: EVAL_TOKEN_TTL_MS,
    label: 'eval',
    now,
  });

  return { uid, token: created.token, expiresAt: created.expiresAt };
}
