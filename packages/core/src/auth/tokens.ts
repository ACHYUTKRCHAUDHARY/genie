import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { apiTokens, getDb } from '../db';
import { AppError } from '../errors';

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
  const label = options.label ? options.label.slice(0, 80) : null;

  await getDb().insert(apiTokens).values({
    tokenHash,
    userId: uid,
    label,
    expiresAt,
    revokedAt: null,
    createdAt: now,
  });

  return {
    token,
    tokenHash,
    expiresAt,
    ...(label ? { label } : {}),
  };
}

const TOKEN_CACHE_TTL_MS = 30_000;
const TOKEN_CACHE_MAX_ENTRIES = 1_000;
const tokenVerifyCache = new Map<
  string,
  { uid: string; tokenExpiresAtMs: number; cacheExpiresAtMs: number }
>();

function setTokenCache(
  tokenHash: string,
  entry: { uid: string; tokenExpiresAtMs: number; cacheExpiresAtMs: number },
  nowMs: number,
): void {
  if (tokenVerifyCache.size >= TOKEN_CACHE_MAX_ENTRIES) {
    for (const [k, v] of tokenVerifyCache) {
      if (nowMs >= v.cacheExpiresAtMs || nowMs >= v.tokenExpiresAtMs) {
        tokenVerifyCache.delete(k);
      }
    }
    while (tokenVerifyCache.size >= TOKEN_CACHE_MAX_ENTRIES) {
      const oldest = tokenVerifyCache.keys().next().value;
      if (oldest === undefined) break;
      tokenVerifyCache.delete(oldest);
    }
  }
  tokenVerifyCache.set(tokenHash, entry);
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
  const nowMs = now.getTime();
  const cached = tokenVerifyCache.get(tokenHash);
  if (
    cached &&
    nowMs < cached.cacheExpiresAtMs &&
    nowMs < cached.tokenExpiresAtMs
  ) {
    return { uid: cached.uid, tokenHash };
  }

  const [row] = await getDb()
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.tokenHash, tokenHash))
    .limit(1);

  if (!row) {
    throw new AppError(
      'UNAUTHORIZED',
      'Invalid bearer token.',
      'Create a new API token from your profile page or POST /api/eval/token.',
      401,
    );
  }

  if (row.revokedAt !== null) {
    tokenVerifyCache.delete(tokenHash);
    throw new AppError(
      'UNAUTHORIZED',
      'This bearer token has been revoked.',
      'Create a new API token.',
      401,
    );
  }

  if (row.expiresAt.getTime() <= nowMs) {
    tokenVerifyCache.delete(tokenHash);
    throw new AppError(
      'UNAUTHORIZED',
      'This bearer token has expired.',
      'Create a new API token.',
      401,
    );
  }

  setTokenCache(
    tokenHash,
    {
      uid: row.userId,
      tokenExpiresAtMs: row.expiresAt.getTime(),
      cacheExpiresAtMs: nowMs + TOKEN_CACHE_TTL_MS,
    },
    nowMs,
  );

  return { uid: row.userId, tokenHash };
}

export interface ApiTokenSummary {
  tokenHash: string;
  label?: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export async function listApiTokens(uid: string): Promise<ApiTokenSummary[]> {
  const rows = await getDb()
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.userId, uid));

  return rows
    .map((r) => ({
      tokenHash: r.tokenHash,
      ...(r.label ? { label: r.label } : {}),
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      revokedAt: r.revokedAt,
    }))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function revokeApiToken(
  uid: string,
  tokenHash: string,
  now: Date = new Date(),
): Promise<void> {
  const [existing] = await getDb()
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.tokenHash, tokenHash))
    .limit(1);

  if (!existing || existing.userId !== uid) {
    throw new AppError(
      'NOT_FOUND',
      'API token not found.',
      'Check the token identifier and try again.',
      404,
    );
  }

  await getDb()
    .update(apiTokens)
    .set({ revokedAt: now })
    .where(eq(apiTokens.tokenHash, tokenHash));
  tokenVerifyCache.delete(tokenHash);
}
