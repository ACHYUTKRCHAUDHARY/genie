import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_URL: z.string().url().optional(),
  BACKEND_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1).optional(),
  SIM_SPEED: z.coerce.number().positive().max(1000).default(1),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type BackendEnv = z.infer<typeof EnvSchema>;

export function loadBackendEnv(source: Record<string, string | undefined> = process.env): BackendEnv {
  const parsed = EnvSchema.safeParse({
    NODE_ENV: source.NODE_ENV || undefined,
    APP_URL: source.APP_URL || undefined,
    // Render injects PORT automatically; fall back to BACKEND_PORT locally.
    BACKEND_PORT: source.PORT || source.BACKEND_PORT || undefined,
    DATABASE_URL: source.DATABASE_URL || undefined,
    SIM_SPEED: source.SIM_SPEED || undefined,
    LOG_LEVEL: source.LOG_LEVEL || undefined,
  });

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid backend environment configuration: ${issues}`);
  }
  return parsed.data;
}
