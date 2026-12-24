import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { closeDb, getPool, isAppError, SlidingWindowRateLimiter, verifyBearerToken } from '@twiggy/core';
import { loadBackendEnv } from './config/env';
import { createTwiggyMcpServer } from './mcp/server';
import { logger } from './middleware/logger';
import { resolveRequestId, SECURITY_HEADERS } from './middleware/security';

const mcpLimiter = new SlidingWindowRateLimiter(120, 60_000);

function writeJson(res: ServerResponse, status: number, body: unknown, requestId: string): void {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'x-request-id': requestId,
  });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, maxBytes = 256 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const host = req.headers.host ?? 'localhost:4000';
  const url = new URL(req.url ?? '/', `http://${host}`);
  const webHeaders = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (typeof v === 'string') webHeaders.set(k, v);
    else if (Array.isArray(v)) webHeaders.set(k, v.join(', '));
  }
  const requestId = resolveRequestId(webHeaders);

  if (url.pathname === '/health' && req.method === 'GET') {
    if (url.searchParams.get('deep') === '1') {
      try {
        await getPool().query('SELECT 1');
        writeJson(res, 200, { status: 'ok', service: 'twiggy-backend', db: 'ok' }, requestId);
      } catch {
        writeJson(res, 503, { status: 'degraded', service: 'twiggy-backend', db: 'unreachable' }, requestId);
      }
      return;
    }
    writeJson(res, 200, { status: 'ok', service: 'twiggy-backend' }, requestId);
    return;
  }

  if (url.pathname === '/mcp' && (req.method === 'POST' || req.method === 'GET' || req.method === 'DELETE')) {
    let uid: string;
    let tokenHash: string;
    try {
      const auth = await verifyBearerToken(webHeaders.get('authorization'));
      uid = auth.uid;
      tokenHash = auth.tokenHash;
    } catch (err) {
      const status = isAppError(err) ? err.statusCode : 401;
      const message = isAppError(err) ? err.message : 'Unauthorized';
      res.writeHead(status, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'WWW-Authenticate': 'Bearer',
        'x-request-id': requestId,
      });
      res.end(JSON.stringify({ error: { code: 'UNAUTHORIZED', message } }));
      return;
    }

    const rl = mcpLimiter.check(tokenHash);
    if (!rl.allowed) {
      res.writeHead(429, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Retry-After': String(rl.retryAfterSec),
        'x-request-id': requestId,
      });
      res.end(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many MCP requests.' } }));
      return;
    }

    let body: string | undefined;
    if (req.method === 'POST') {
      try {
        body = await readBody(req);
      } catch {
        writeJson(res, 413, { error: { code: 'INVALID_INPUT', message: 'Request body too large.' } }, requestId);
        return;
      }
    }

    const webReq = new Request(url.toString(), {
      method: req.method,
      headers: webHeaders,
      ...(body !== undefined ? { body } : {}),
    });

    const server = createTwiggyMcpServer(uid);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    try {
      await server.connect(transport);
      const webRes = await transport.handleRequest(webReq);
      const outHeaders: Record<string, string> = { ...SECURITY_HEADERS, 'x-request-id': requestId };
      webRes.headers.forEach((v, k) => {
        outHeaders[k] = v;
      });
      res.writeHead(webRes.status, outHeaders);
      const buf = Buffer.from(await webRes.arrayBuffer());
      res.end(buf);
    } catch (err) {
      logger.error('mcp_server_error', {
        requestId,
        message: err instanceof Error ? err.message : 'unknown',
      });
      writeJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: 'MCP request failed.' } }, requestId);
    }
    return;
  }

  writeJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Route not found.' } }, requestId);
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

  server.listen(env.BACKEND_PORT, () => {
    logger.info('backend_started', { port: env.BACKEND_PORT, nodeEnv: env.NODE_ENV });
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
