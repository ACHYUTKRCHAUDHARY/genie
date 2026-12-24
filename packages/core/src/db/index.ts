import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type TwiggyDb = NodePgDatabase<typeof schema>;

let cachedPool: Pool | null = null;
let cachedDb: TwiggyDb | null = null;

export function getDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL environment variable is required for PostgreSQL.');
  }
  // Preserve strict verify-full TLS semantics and silence pg-connection-string warning.
  try {
    const parsed = new URL(url);
    const sslMode = parsed.searchParams.get('sslmode');
    if (
      (sslMode === 'require' || sslMode === 'prefer' || sslMode === 'verify-ca') &&
      !parsed.searchParams.has('uselibpqcompat')
    ) {
      parsed.searchParams.set('sslmode', 'verify-full');
      return parsed.toString();
    }
  } catch {
    // Non-URL DSN; return verbatim.
  }
  return url;
}

export function getPool(): Pool {
  if (cachedPool) return cachedPool;
  cachedPool = new Pool({
    connectionString: getDatabaseUrl(),
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  // Prevent unhandled error crashes when serverless Postgres closes an idle socket.
  cachedPool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err.message);
  });
  return cachedPool;
}

export function getDb(): TwiggyDb {
  if (cachedDb) return cachedDb;
  cachedDb = drizzle(getPool(), { schema });
  return cachedDb;
}

export async function closeDb(): Promise<void> {
  if (cachedPool) {
    await cachedPool.end();
    cachedPool = null;
    cachedDb = null;
  }
}

export * from './schema';
