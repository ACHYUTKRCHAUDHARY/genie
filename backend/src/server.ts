import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { NextRequest } from 'next/server';
import { closeDb } from './core/db';
import { loadBackendEnv } from './config/env';
import { logger } from './middleware/logger';
import { resolveRequestId, SECURITY_HEADERS } from './middleware/security';

import * as authLogin from './routes/api/auth/login/route';
import * as authSession from './routes/api/auth/session/route';
import * as authSignup from './routes/api/auth/signup/route';
import * as cart from './routes/api/cart/route';
import * as cartItems from './routes/api/cart/items/route';
import * as chat from './routes/api/chat/route';
import * as chatConfirm from './routes/api/chat/confirm/route';
import * as evalToken from './routes/api/eval/token/route';
import * as group from './routes/api/group/route';
import * as groupCode from './routes/api/group/[code]/route';
import * as groupCodeItems from './routes/api/group/[code]/items/route';
import * as groupCodePlace from './routes/api/group/[code]/place/route';
import * as orders from './routes/api/orders/route';
import * as ordersPreview from './routes/api/orders/preview/route';
import * as ordersUsual from './routes/api/orders/usual/route';
import * as orderId from './routes/api/orders/[id]/route';
import * as orderIdCancel from './routes/api/orders/[id]/cancel/route';
import * as orderIdEvents from './routes/api/orders/[id]/events/route';
import * as profile from './routes/api/profile/route';
import * as restaurants from './routes/api/restaurants/route';
import * as restaurantMenu from './routes/api/restaurants/[id]/menu/route';
import * as tokens from './routes/api/tokens/route';
import * as tokenHash from './routes/api/tokens/[hash]/route';
import * as health from './routes/health/route';
import * as mcp from './routes/mcp/route';

type Handler = (
  req: NextRequest,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response> | Response;

interface RouteModule {
  GET?: Handler;
  POST?: Handler;
  PUT?: Handler;
  DELETE?: Handler;
}

interface CompiledRoute {
  regex: RegExp;
  keys: string[];
  mod: RouteModule;
}

function compile(pattern: string, mod: unknown): CompiledRoute {
  const keys: string[] = [];
  const regexStr = pattern.replace(/:([a-zA-Z0-9_]+)/g, (_, key: string) => {
    keys.push(key);
    return '([^/]+)';
  });
  return { regex: new RegExp(`^${regexStr}$`), keys, mod: mod as RouteModule };
}

export const BACKEND_ROUTES: CompiledRoute[] = [
  compile('/health', health),
  compile('/mcp', mcp),
  compile('/api/auth/login', authLogin),
  compile('/api/auth/signup', authSignup),
  compile('/api/auth/session', authSession),
  compile('/api/profile', profile),
  compile('/api/tokens', tokens),
  compile('/api/tokens/:hash', tokenHash),
  compile('/api/eval/token', evalToken),
  compile('/api/restaurants', restaurants),
  compile('/api/restaurants/:id/menu', restaurantMenu),
  compile('/api/cart', cart),
  compile('/api/cart/items', cartItems),
  compile('/api/orders', orders),
  compile('/api/orders/preview', ordersPreview),
  compile('/api/orders/usual', ordersUsual),
  compile('/api/orders/:id', orderId),
  compile('/api/orders/:id/cancel', orderIdCancel),
  compile('/api/orders/:id/events', orderIdEvents),
  compile('/api/chat', chat),
  compile('/api/chat/confirm', chatConfirm),
  compile('/api/group', group),
  compile('/api/group/:code', groupCode),
  compile('/api/group/:code/items', groupCodeItems),
  compile('/api/group/:code/place', groupCodePlace),
];

const MAX_BODY_BYTES = 256 * 1024;

function writeJson(res: ServerResponse, status: number, body: unknown, requestId: string): void {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'x-request-id': requestId,
  });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const startedAt = Date.now();
  const host = req.headers.host ?? 'localhost:4000';
  const url = new URL(req.url ?? '/', `http://${host}`);
  const method = (req.method ?? 'GET').toUpperCase() as keyof RouteModule;

  const webHeaders = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') webHeaders.set(k, v);
    else if (Array.isArray(v)) webHeaders.set(k, v.join(', '));
  }
  const requestId = resolveRequestId(webHeaders);

  // Handle CORS preflight cleanly if called directly from an allowed frontend origin.
  const origin = webHeaders.get('origin');
  const allowedOrigin = process.env.APP_URL;
  const corsHeaders: Record<string, string> = {};
  if (origin && allowedOrigin && origin === allowedOrigin) {
    corsHeaders['Access-Control-Allow-Origin'] = origin;
    corsHeaders['Access-Control-Allow-Credentials'] = 'true';
    corsHeaders['Access-Control-Allow-Methods'] = 'GET,POST,PUT,DELETE,OPTIONS';
    corsHeaders['Access-Control-Allow-Headers'] = 'Content-Type,Authorization,x-request-id';
    corsHeaders['Vary'] = 'Origin';
  }
  if (method === ('OPTIONS' as keyof RouteModule)) {
    res.writeHead(204, { ...SECURITY_HEADERS, ...corsHeaders, 'x-request-id': requestId });
    res.end();
    return;
  }

  const match = BACKEND_ROUTES.map((r) => ({ r, m: url.pathname.match(r.regex) })).find(
    (entry) => entry.m !== null,
  );
  if (!match || !match.m) {
    writeJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found.' } }, requestId);
    return;
  }

  const handler = match.r.mod[method];
  if (!handler) {
    writeJson(res, 405, { error: { code: 'INVALID_INPUT', message: `Method ${method} not allowed.` } }, requestId);
    return;
  }

  const params: Record<string, string> = {};
  for (let i = 0; i < match.r.keys.length; i++) {
    params[match.r.keys[i]!] = decodeURIComponent(match.m[i + 1] ?? '');
  }

  let body: Uint8Array | undefined;
  if (method !== 'GET' && method !== 'DELETE') {
    try {
      const buf = await readBody(req);
      if (buf.length > 0) body = new Uint8Array(buf);
    } catch {
      writeJson(res, 413, { error: { code: 'INVALID_INPUT', message: 'Request body too large.' } }, requestId);
      return;
    }
  }

  const nextReq = new NextRequest(url.toString(), {
    method,
    headers: webHeaders,
    ...(body !== undefined ? { body: body as unknown as ConstructorParameters<typeof NextRequest>[1] extends { body?: infer B } ? B : never } : {}),
  });

  const webRes = await handler(nextReq, { params: Promise.resolve(params) });
  const outHeaders: Record<string, string> = {
    ...SECURITY_HEADERS,
    ...corsHeaders,
    'x-request-id': requestId,
  };
  webRes.headers.forEach((v, k) => {
    outHeaders[k] = v;
  });

  const contentType = webRes.headers.get('content-type') ?? '';
  res.writeHead(webRes.status, outHeaders);

  if (contentType.includes('text/event-stream') && webRes.body) {
    const reader = webRes.body.getReader();
    const abort = () => {
      void reader.cancel().catch(() => {});
    };
    req.on('close', abort);
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(value);
      }
    } finally {
      req.off('close', abort);
      res.end();
    }
    return;
  }

  const outBuf = Buffer.from(await webRes.arrayBuffer());
  res.end(outBuf);

  logger.info('http_request', {
    requestId,
    method,
    path: url.pathname,
    status: webRes.status,
    durationMs: Date.now() - startedAt,
  });
}

const isDirectRun =
  process.argv[1] && (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  const env = loadBackendEnv();
  const server = createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      logger.error('unhandled_http_error', {
        message: err instanceof Error ? err.message : 'unknown',
      });
      if (!res.headersSent) {
        writeJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } }, 'err');
      }
    });
  });

  server.listen(env.BACKEND_PORT, '0.0.0.0', () => {
    logger.info('backend_started', {
      host: '0.0.0.0',
      port: env.BACKEND_PORT,
      nodeEnv: env.NODE_ENV,
      routes: BACKEND_ROUTES.length,
    });
  });

  const shutdown = (signal: string) => {
    logger.info('backend_shutdown_start', { signal });
    server.close(() => {
      void closeDb().finally(() => {
        logger.info('backend_shutdown_complete', { signal });
        process.exit(0);
      });
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
