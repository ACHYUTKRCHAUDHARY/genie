import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { isAppError, SlidingWindowRateLimiter, verifyBearerToken } from '@twiggy/core';
import { createTwiggyMcpServer } from '@/lib/mcp/server';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 256 * 1024; // 256 KB
const mcpLimiter = new SlidingWindowRateLimiter(120, 60_000);

function isOriginAllowed(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true; // Non-browser MCP clients omit Origin.
  const allowed = new Set<string>();
  const reqOrigin = new URL(req.url).origin;
  allowed.add(reqOrigin);
  if (process.env.APP_URL) {
    try {
      allowed.add(new URL(process.env.APP_URL).origin);
    } catch {
      // ignore malformed env
    }
  }
  return allowed.has(origin);
}

async function handleMcp(req: Request): Promise<Response> {
  if (!isOriginAllowed(req)) {
    return Response.json(
      { error: { code: 'UNAUTHORIZED', message: 'Origin not allowed.' } },
      { status: 403 },
    );
  }

  const contentLength = Number(req.headers.get('content-length') ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return Response.json(
      { error: { code: 'INVALID_INPUT', message: 'Request body too large.' } },
      { status: 413 },
    );
  }

  let uid: string;
  let tokenHash: string;
  try {
    const auth = await verifyBearerToken(req.headers.get('authorization'));
    uid = auth.uid;
    tokenHash = auth.tokenHash;
  } catch (err) {
    const status = isAppError(err) ? err.statusCode : 401;
    const message = isAppError(err) ? err.message : 'Unauthorized';
    return Response.json(
      { error: { code: 'UNAUTHORIZED', message } },
      { status, headers: { 'WWW-Authenticate': 'Bearer' } },
    );
  }

  const rl = mcpLimiter.check(tokenHash);
  if (!rl.allowed) {
    return Response.json(
      { error: { code: 'RATE_LIMITED', message: 'Too many MCP requests.' } },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    );
  }

  // Stateless transport: fresh server + transport per request (safe for restarts & scaling).
  const server = createTwiggyMcpServer(uid);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(req);
  } catch (err) {
    console.error('MCP transport error:', err instanceof Error ? err.message : 'unknown');
    return Response.json(
      { error: { code: 'INTERNAL_ERROR', message: 'MCP request failed.' } },
      { status: 500 },
    );
  }
}

export async function POST(req: Request): Promise<Response> {
  return handleMcp(req);
}

export async function GET(req: Request): Promise<Response> {
  return handleMcp(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return handleMcp(req);
}
