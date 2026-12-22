import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createApiToken, GENIE_SHORT_TOKEN_TTL_MS } from '@twiggy/core';
import { callMcpTool } from '@/lib/agent/mcp-client';
import { handleRouteError, requireUserId } from '@/lib/http';

const ConfirmSchema = z.object({
  confirmationId: z.string().min(1),
  acknowledgeHighValue: z.boolean().optional(),
});

/**
 * Explicit Confirm button endpoint: calls /mcp place_order directly from code.
 */
export async function POST(req: NextRequest) {
  try {
    const { uid } = await requireUserId(req);
    const body = await req.json().catch(() => null);
    const parsed = ConfirmSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'confirmationId is required.', hint: 'Preview your order first.' } },
        { status: 400 },
      );
    }

    const { token } = await createApiToken(uid, {
      ttlMs: GENIE_SHORT_TOKEN_TTL_MS,
      label: 'genie-confirm',
    });
    const mcpUrl = `${req.nextUrl.origin}/mcp`;

    const placed = await callMcpTool(mcpUrl, token, 'place_order', {
      confirmation_id: parsed.data.confirmationId,
      acknowledge_high_value: parsed.data.acknowledgeHighValue,
    });

    if (!placed.ok) {
      return NextResponse.json(
        { error: { code: 'CONFIRMATION_INVALID', message: placed.text, hint: 'Preview your order again.' } },
        { status: 409 },
      );
    }

    return NextResponse.json({ order: placed.structuredContent, text: placed.text });
  } catch (err) {
    return handleRouteError(err);
  }
}
