/**
 * Thin HTTP client for Genie to call the /mcp Streamable HTTP endpoint.
 * Genie orders ONLY through MCP tools — never by importing @twiggy/core.
 */
export interface McpToolCallResult {
  ok: boolean;
  text: string;
  structuredContent?: Record<string, unknown>;
  durationMs: number;
}

export async function callMcpTool(
  mcpUrl: string,
  bearerToken: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const start = Date.now();
  const res = await fetch(mcpUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    }),
  });

  const durationMs = Date.now() - start;
  const rawText = await res.text();
  if (!res.ok) {
    return {
      ok: false,
      text: `MCP HTTP ${res.status}`,
      durationMs,
    };
  }

  let parsed: Record<string, unknown> | null = null;
  if (rawText.trim().startsWith('{')) {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } else {
    const dataLine = rawText.split('\n').find((l) => l.startsWith('data: '));
    if (dataLine) parsed = JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
  }

  const result = (parsed?.result ?? {}) as {
    isError?: boolean;
    content?: Array<{ text?: string }>;
    structuredContent?: Record<string, unknown>;
  };

  return {
    ok: !result.isError,
    text: result.content?.[0]?.text ?? (result.isError ? 'Tool failed.' : 'Done.'),
    structuredContent: result.structuredContent,
    durationMs,
  };
}
