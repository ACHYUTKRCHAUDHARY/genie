import { randomUUID } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { normalizeAllergens } from '../allergens';
import { AppError } from '../errors';
import { COLLECTIONS, getAdminAuth, getDb } from '../firebase';
import {
  CITY_CENTRES,
  EvalTokenInputSchema,
  ProfileInputSchema,
  resolveCity,
  type ProfileDoc,
  type ProfileInput,
} from '../types';
import { createApiToken, EVAL_TOKEN_TTL_MS } from './tokens';

export const SESSION_COOKIE_NAME = '__session';
export const SESSION_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date(0);
}

export async function ensureUserAndCart(
  uid: string,
  email: string | null,
  isEval: boolean,
  now: Date = new Date(),
): Promise<void> {
  const db = getDb();
  const userRef = db.collection(COLLECTIONS.users).doc(uid);
  const cartRef = db.collection(COLLECTIONS.carts).doc(uid);

  await db.runTransaction(async (tx) => {
    const [userSnap, cartSnap] = await Promise.all([tx.get(userRef), tx.get(cartRef)]);
    const ts = Timestamp.fromDate(now);

    if (!userSnap.exists) {
      tx.set(userRef, {
        uid,
        email: email ? email.trim().toLowerCase() : null,
        isEval,
        createdAt: ts,
        updatedAt: ts,
      });
    }

    if (!cartSnap.exists) {
      tx.set(cartRef, {
        uid,
        restaurantId: null,
        items: {},
        version: 1,
        createdAt: ts,
        updatedAt: ts,
      });
    }
  });
}

export async function getProfile(uid: string): Promise<ProfileDoc | null> {
  const snap = await getDb().collection(COLLECTIONS.profiles).doc(uid).get();
  if (!snap.exists) return null;
  const d = snap.data();
  if (!d) return null;

  return {
    uid,
    diet: d.diet,
    allergens: Array.isArray(d.allergens) ? d.allergens : [],
    defaultBudget: d.defaultBudget,
    address: d.address,
    city: d.city,
    lat: d.lat,
    lng: d.lng,
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
  };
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
  const profileRef = db.collection(COLLECTIONS.profiles).doc(uid);
  const cartRef = db.collection(COLLECTIONS.carts).doc(uid);
  const ts = Timestamp.fromDate(now);

  let createdAt = now;

  await db.runTransaction(async (tx) => {
    const [profileSnap, cartSnap] = await Promise.all([
      tx.get(profileRef),
      tx.get(cartRef),
    ]);

    if (profileSnap.exists) {
      createdAt = toDate(profileSnap.data()?.createdAt);
    }

    tx.set(profileRef, {
      uid,
      diet: parsed.data.diet,
      allergens: canonical,
      defaultBudget: parsed.data.defaultBudget,
      address: parsed.data.address,
      city,
      lat,
      lng,
      createdAt: Timestamp.fromDate(createdAt),
      updatedAt: ts,
    });

    // Saving the profile always bumps cart version so older confirmations are invalidated.
    if (cartSnap.exists) {
      const currentVersion = Number(cartSnap.data()?.version ?? 1);
      tx.update(cartRef, {
        version: currentVersion + 1,
        updatedAt: ts,
      });
    } else {
      tx.set(cartRef, {
        uid,
        restaurantId: null,
        items: {},
        version: 2,
        createdAt: ts,
        updatedAt: ts,
      });
    }
  });

  return {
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
  const ts = Timestamp.fromDate(now);

  // Eval users have no Firebase Auth account.
  await db.runTransaction(async (tx) => {
    tx.set(db.collection(COLLECTIONS.users).doc(uid), {
      uid,
      email: null,
      isEval: true,
      createdAt: ts,
      updatedAt: ts,
    });
    tx.set(db.collection(COLLECTIONS.profiles).doc(uid), {
      uid,
      diet: parsed.data.diet,
      allergens: canonical,
      defaultBudget: parsed.data.budget,
      address: centre.address,
      city,
      lat: centre.lat,
      lng: centre.lng,
      createdAt: ts,
      updatedAt: ts,
    });
    tx.set(db.collection(COLLECTIONS.carts).doc(uid), {
      uid,
      restaurantId: null,
      items: {},
      version: 1,
      createdAt: ts,
      updatedAt: ts,
    });
  });

  const created = await createApiToken(uid, {
    ttlMs: EVAL_TOKEN_TTL_MS,
    label: 'eval',
    now,
  });

  return { uid, token: created.token, expiresAt: created.expiresAt };
}

export async function createSessionCookieFromIdToken(
  idToken: string,
  now: Date = new Date(),
): Promise<{ uid: string; email: string | null; cookie: string }> {
  const auth = getAdminAuth();
  const decoded = await auth.verifyIdToken(idToken);
  const email = decoded.email ?? null;
  await ensureUserAndCart(decoded.uid, email, false, now);
  const cookie = await auth.createSessionCookie(idToken, {
    expiresIn: SESSION_COOKIE_MAX_AGE_MS,
  });
  return { uid: decoded.uid, email, cookie };
}

export async function verifySessionCookie(cookie: string | undefined): Promise<{ uid: string }> {
  if (!cookie) {
    throw new AppError(
      'UNAUTHORIZED',
      'Not signed in.',
      'Sign in to continue.',
      401,
    );
  }
  try {
    const decoded = await getAdminAuth().verifySessionCookie(cookie, true);
    return { uid: decoded.uid };
  } catch {
    throw new AppError(
      'UNAUTHORIZED',
      'Session is invalid or expired.',
      'Sign in again to continue.',
      401,
    );
  }
}
