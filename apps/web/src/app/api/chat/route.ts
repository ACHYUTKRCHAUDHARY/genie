import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createApiToken, GENIE_SHORT_TOKEN_TTL_MS } from '@twiggy/core';
import {
  evaluateConfirmationGate,
  type PendingConfirmation,
} from '@/lib/agent/confirmation';
import {
  extractConstraints,
  type StatedConstraints,
} from '@/lib/agent/constraints';
import { parseChatIntent } from '@/lib/agent/intents';
import { callMcpTool } from '@/lib/agent/mcp-client';
import {
  assertAllowedOrigin,
  assertJsonContentType,
  handleRouteError,
  requireUserId,
} from '@/lib/http';

const ChatRequestSchema = z.object({
  chatId: z.string().min(1).max(100),
  message: z.string().trim().min(1).max(1000),
});

interface ChatSessionState {
  constraints: StatedConstraints;
  pending: PendingConfirmation | null;
}

// Server-side per-user/per-chat state (never trust client-sent constraints or pending confirmations).
const sessionStore = new Map<string, ChatSessionState>();
// Reuse short-lived internal MCP token per user for 5 min to avoid a DB INSERT per chat turn.
const internalTokenCache = new Map<string, { token: string; expiresAtMs: number }>();

const MAX_SESSION_ENTRIES = 1_000;
const MAX_INTERNAL_TOKEN_ENTRIES = 500;

function trimMap<T>(map: Map<string, T>, max: number): void {
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

async function getInternalMcpToken(uid: string): Promise<string> {
  const cached = internalTokenCache.get(uid);
  if (cached && Date.now() < cached.expiresAtMs) {
    return cached.token;
  }
  const { token } = await createApiToken(uid, {
    ttlMs: GENIE_SHORT_TOKEN_TTL_MS,
    label: 'genie-internal',
  });
  internalTokenCache.set(uid, {
    token,
    expiresAtMs: Date.now() + 5 * 60_000,
  });
  trimMap(internalTokenCache, MAX_INTERNAL_TOKEN_ENTRIES);
  return token;
}

function sessionKey(uid: string, chatId: string): string {
  return `${uid}::${chatId}`;
}

export async function POST(req: NextRequest) {
  try {
    assertAllowedOrigin(req);
    assertJsonContentType(req);
    const { uid } = await requireUserId(req);
    const body = await req.json().catch(() => null);
    const parsed = ChatRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'INVALID_INPUT', message: 'Message is required.', hint: 'Type a request for Genie.' } },
        { status: 400 },
      );
    }

    const { chatId, message } = parsed.data;
    const key = sessionKey(uid, chatId);
    const state = sessionStore.get(key) ?? {
      constraints: { excludeAllergens: [] },
      pending: null,
    };

    const mcpUrl = `${req.nextUrl.origin}/mcp`;

    // 1. Check code-only confirmation gate BEFORE calling any model or creating tokens.
    const decision = evaluateConfirmationGate(state.pending, message);

    if (decision.action === 'ask_high_value_second_confirm' && state.pending) {
      state.pending = { ...state.pending, highValuePrompted: true };
      sessionStore.set(key, state);
      return NextResponse.json({
        reply: `This is a large order totaling ₹${state.pending.total} (above ₹2,000). Please reply "confirm" or tap the button once more to place it.`,
        tools: [],
        pendingPreview: {
          ...state.pending,
          items: [],
          warnings: ['Orders above ₹2,000 require a second confirmation.'],
        },
        cartUpdated: false,
      });
    }

    if (decision.action === 'place') {
      const token = await getInternalMcpToken(uid);
      const placed = await callMcpTool(mcpUrl, token, 'place_order', {
        confirmation_id: decision.confirmationId,
        acknowledge_high_value: decision.acknowledgeHighValue,
      });
      state.pending = null;
      sessionStore.set(key, state);

      if (!placed.ok) {
        return NextResponse.json({
          reply: placed.text,
          tools: [
            {
              id: `t_${Date.now()}`,
              tool: 'place_order',
              label: 'Placing order',
              state: 'failed',
              durationMs: placed.durationMs,
              resultSummary: placed.text,
            },
          ],
          cartUpdated: true,
        });
      }

      const sc = placed.structuredContent ?? {};
      return NextResponse.json({
        reply: `Order placed! Order ID: ${String(sc.order_id ?? '')}. Total ₹${String(sc.total ?? '')}, ETA ${String(sc.eta_min ?? '')} min.`,
        tools: [
          {
            id: `t_${Date.now()}`,
            tool: 'place_order',
            label: 'Placing order',
            state: 'done',
            durationMs: placed.durationMs,
            resultSummary: placed.text,
          },
        ],
        order: sc,
        pendingPreview: null,
        cartUpdated: true,
      });
    }

    // Any other message (including "yes but add a coke") drops the pending confirmation.
    if (decision.action === 'drop_and_route_to_model') {
      state.pending = null;
    }

    // 2. Extract and persist hard constraints in code.
    state.constraints = extractConstraints(message, state.constraints);
    sessionStore.set(key, state);
    trimMap(sessionStore, MAX_SESSION_ENTRIES);

    // 2b. Handle multi-turn edits & one-question clarifications before searching.
    const intent = parseChatIntent(message);
    if (intent.kind === 'clarify') {
      return NextResponse.json({
        reply: intent.question,
        tools: [],
        pendingPreview: null,
        cartUpdated: false,
      });
    }

    if (intent.kind === 'set_quantity' || intent.kind === 'remove_item') {
      const token = await getInternalMcpToken(uid);
      const cartRes = await callMcpTool(mcpUrl, token, 'view_cart', {});
      const cartData = (cartRes.structuredContent ?? {}) as {
        items?: Array<{ dish_id: string; name: string; quantity: number }>;
      };
      const items = cartData.items ?? [];

      if (items.length === 0) {
        return NextResponse.json({
          reply: 'Your cart is currently empty. Tell me what you would like to order first.',
          tools: [
            {
              id: `t_${Date.now()}`,
              tool: 'view_cart',
              label: 'Checking cart',
              state: cartRes.ok ? 'done' : 'failed',
              durationMs: cartRes.durationMs,
              resultSummary: cartRes.text,
            },
          ],
          pendingPreview: null,
          cartUpdated: false,
        });
      }

      const target =
        intent.kind === 'set_quantity'
          ? items.length === 1
            ? items[0]
            : null
          : items.find((i) => i.name.toLowerCase().includes(intent.query));

      if (!target) {
        const names = items.map((i) => i.name).join(', ');
        return NextResponse.json({
          reply:
            intent.kind === 'set_quantity'
              ? `Which dish should I update to ${intent.quantity}? Your cart has: ${names}.`
              : `I could not find "${intent.query}" in your cart. Your cart has: ${names}.`,
          tools: [
            {
              id: `t_${Date.now()}`,
              tool: 'view_cart',
              label: 'Checking cart',
              state: 'done',
              durationMs: cartRes.durationMs,
              resultSummary: cartRes.text,
            },
          ],
          pendingPreview: null,
          cartUpdated: false,
        });
      }

      const nextQty = intent.kind === 'remove_item' ? 0 : intent.quantity;
      const editRes = await callMcpTool(mcpUrl, token, 'add_to_cart', {
        dish_id: target.dish_id,
        quantity: nextQty,
        mode: 'set',
      });
      state.pending = null;
      sessionStore.set(key, state);

      return NextResponse.json({
        reply: editRes.ok
          ? nextQty === 0
            ? `Removed ${target.name} from your cart.`
            : `Updated ${target.name} to quantity ${nextQty}.`
          : editRes.text,
        tools: [
          {
            id: `t_${Date.now()}_v`,
            tool: 'view_cart',
            label: 'Checking cart',
            state: 'done',
            durationMs: cartRes.durationMs,
            resultSummary: cartRes.text,
          },
          {
            id: `t_${Date.now()}_u`,
            tool: 'add_to_cart',
            label: nextQty === 0 ? 'Removing item' : 'Updating quantity',
            state: editRes.ok ? 'done' : 'failed',
            durationMs: editRes.durationMs,
            resultSummary: editRes.text,
          },
        ],
        pendingPreview: null,
        cartUpdated: editRes.ok,
      });
    }

    // 3. Call /mcp search_restaurants using code-enforced constraints (model cannot drop them).
    const searchArgs: Record<string, unknown> = { limit: 5 };
    if (state.constraints.maxTotal !== undefined) searchArgs.max_price = state.constraints.maxTotal;
    if (state.constraints.maxEtaMin !== undefined) searchArgs.max_eta_min = state.constraints.maxEtaMin;
    if (state.constraints.spiceLevel !== undefined) searchArgs.spice_level = state.constraints.spiceLevel;
    if (state.constraints.diet) searchArgs.diet = state.constraints.diet;
    if (state.constraints.excludeAllergens.length > 0) {
      searchArgs.exclude_allergens = state.constraints.excludeAllergens;
    }

    const token = await getInternalMcpToken(uid);
    const searchResult = await callMcpTool(mcpUrl, token, 'search_restaurants', searchArgs);
    const sc = (searchResult.structuredContent ?? {}) as {
      restaurants?: Array<{
        id: string;
        name: string;
        dishes: Array<{
          id: string;
          name: string;
          price: number;
          eta_min: number;
          diet_class: 'veg' | 'egg' | 'nonveg';
          jain_friendly: boolean;
          spice_level: number;
          rating: number | null;
        }>;
      }>;
      filter_hint?: string;
    };

    const dishes = (sc.restaurants ?? []).flatMap((r) =>
      r.dishes.slice(0, 2).map((d) => ({
        id: d.id,
        name: d.name,
        restaurantName: r.name,
        price: d.price,
        etaMin: d.eta_min,
        dietClass: d.diet_class,
        jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level,
        rating: d.rating,
      })),
    ).slice(0, 6);

    const hasKey = Boolean(process.env.LLM_API_KEY && !process.env.LLM_API_KEY.startsWith('replace_'));
    const reply = !searchResult.ok
      ? searchResult.text
      : dishes.length === 0
        ? sc.filter_hint ?? 'No dishes matched every constraint. Would you like to relax the budget or delivery time? (I never relax your diet or allergies.)'
        : hasKey
          ? `Here are ${dishes.length} safe options matching your request. Tap Add on any dish, then Preview order when ready.`
          : `Here are ${dishes.length} safe options matching your constraints (allergen data comes from the dataset and may be incomplete). Tap Add on any dish to build your cart.`;

    return NextResponse.json({
      reply,
      dishes,
      constraints: state.constraints,
      tools: [
        {
          id: `t_${Date.now()}`,
          tool: 'search_restaurants',
          label: 'Searching safe restaurants',
          state: searchResult.ok ? 'done' : 'failed',
          durationMs: searchResult.durationMs,
          args: searchArgs,
          resultSummary: searchResult.text,
        },
      ],
      pendingPreview: null,
      cartUpdated: false,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
