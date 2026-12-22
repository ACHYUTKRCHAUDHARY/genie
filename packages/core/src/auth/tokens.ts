import { createHash, randomBytes } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { AppError } from '../errors';
import { COLLECTIONS, getDb } from '../firebase';

export const TOKEN_PREFIX = 'twg_';
export const DEFAULT_API_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const EVAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const GENIE_SHORT_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

export function generateRawToken(): string {
  return `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
}

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function parseBearerToken(authHeader: string | null | undefined): string | null {
  if (!authHeader) return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const [scheme, token] = parts;
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token) return null;
  return token;
}

export interface CreatedApiToken {
  /** Returned once; only its hash is persisted. */
  token: string;
  tokenHash: string;
  expiresAt: Date;
  label?: string;
}

export async function createApiToken(
  uid: string,
  options: { ttlMs?: number; label?: string; now?: Date } = {},
): Promise<CreatedApiToken> {
  const now = options.now ?? new Date();
  const ttlMs = options.ttlMs ?? DEFAULT_API_TOKEN_TTL_MS;
  const expiresAt = new Date(now.getTime() + ttlMs);
  const token = generateRawToken();
  const tokenHash = hashToken(token);

  const docData: Record<string, unknown> = {
    tokenHash,
    uid,
    createdAt: Timestamp.fromDate(now),
    expiresAt: Timestamp.fromDate(expiresAt),
    revokedAt: null,
  };
  if (options.label) {
    docData.label = options.label.slice(0, 80);
  }

  await getDb().collection(COLLECTIONS.apiTokens).doc(tokenHash).set(docData);

  return {
    token,
    tokenHash,
    expiresAt,
    ...(options.label ? { label: options.label.slice(0, 80) } : {}),
  };
}

export async function verifyBearerToken(
  authHeader: string | null | undefined,
  now: Date = new Date(),
): Promise<{ uid: string; tokenHash: string }> {
  const rawToken = parseBearerToken(authHeader);
  if (!rawToken) {
    throw new AppError(
      'UNAUTHORIZED',
      'Missing or malformed bearer token.',
      'Provide Authorization: Bearer <token>.',
      401,
    );
  }

  const tokenHash = hashToken(rawToken);
  const snap = await getDb().collection(COLLECTIONS.apiTokens).doc(tokenHash).get();
  if (!snap.exists) {
    throw new AppError(
      'UNAUTHORIZED',
      'Invalid bearer token.',
      'Create a new API token from your profile page or POST /api/eval/token.',
      401,
    );
  }

  const data = snap.data();
  if (!data || typeof data.uid !== 'string') {
    throw new AppError(
      'UNAUTHORIZED',
      'Invalid bearer token record.',
      'Create a new API token.',
      401,
    );
  }

  if (data.revokedAt !== null && data.revokedAt !== undefined) {
    throw new AppError(
      'UNAUTHORIZED',
      'This bearer token has been revoked.',
      'Create a new API token.',
      401,
    );
  }

  const expiresAt =
    data.expiresAt instanceof Timestamp
      ? data.expiresAt.toDate()
      : new Date(String(data.expiresAt));

  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
    throw new AppError(
      'UNAUTHORIZED',
      'This bearer token has expired.',
      'Create a new API token.',
      401,
    );
  }

  return { uid: data.uid, tokenHash };
}

export interface ApiTokenSummary {
  tokenHash: string;
  label?: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export async function listApiTokens(uid: string): Promise<ApiTokenSummary[]> {
  const snap = await getDb()
    .collection(COLLECTIONS.apiTokens)
    .where('uid', '==', uid)
    .get();

  return snap.docs
    .map((doc) => {
      const d = doc.data();
      const createdAt = d.createdAt instanceof Timestamp ? d.createdAt.toDate() : new Date(0);
      const expiresAt = d.expiresAt instanceof Timestamp ? d.expiresAt.toDate() : new Date(0);
      const revokedAt = d.revokedAt instanceof Timestamp ? d.revokedAt.toDate() : null;
      return {
        tokenHash: doc.id,
        ...(typeof d.label === 'string' ? { label: d.label } : {}),
        createdAt,
        expiresAt,
        revokedAt,
      };
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function revokeApiToken(
  uid: string,
  tokenHash: string,
  now: Date = new Date(),
): Promise<void> {
  const ref = getDb().collection(COLLECTIONS.apiTokens).doc(tokenHash);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.uid !== uid) {
    throw new AppError(
      'NOT_FOUND',
      'API token not found.',
      'Check the token identifier and try again.',
      404,
    );
  }
  await ref.update({ revokedAt: Timestamp.fromDate(now) });
}
