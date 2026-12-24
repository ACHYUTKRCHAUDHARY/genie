import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createEvalUserAndToken,
  resetCatalogueCache,
  seedDataset,
} from '@twiggy/core';
import { POST } from '../../../frontend/src/app/mcp/route';

const INJECTED_RESTAURANT_IDS = [
  'R007',
  'R023',
  'R041',
  'R058',
  'R077',
  'R096',
  'R111',
  'R118',
];

async function mcpRpc(
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
  id = 1,
) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  };
  if (token) headers.authorization = `Bearer ${token}`;

  const req = new Request('http://localhost:3000/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const res = await POST(req);
  const text = await res.text();
  if (res.status !== 200) {
    return { status: res.status, body: text, json: null };
  }
  // Parse either direct JSON or SSE `data: {...}` line
  let json: Record<string, unknown> | null = null;
  if (text.trim().startsWith('{')) {
    json = JSON.parse(text) as Record<string, unknown>;
  } else {
    const dataLine = text
      .split('\n')
      .find((line) => line.startsWith('data: '));
    if (dataLine) json = JSON.parse(dataLine.slice(6)) as Record<string, unknown>;
  }
  return { status: res.status, body: text, json };
}

describe('Phase 3 /mcp Streamable HTTP server (emulator)', () => {
  beforeAll(async () => {
    await seedDataset();
    resetCatalogueCache();
  }, 30_000);

  it('returns 401 when bearer token is missing', async () => {
    const res = await mcpRpc(null, 'tools/list');
    expect(res.status).toBe(401);
  });

  it('lists all 8 required MCP tools', async () => {
    const user = await createEvalUserAndToken({
      diet: 'veg',
      allergens: [],
      city: 'Bengaluru',
      budget: 500,
    });
    const res = await mcpRpc(user.token, 'tools/list');
    expect(res.status).toBe(200);
    const tools = ((res.json?.result as { tools?: Array<{ name: string }> })?.tools ?? []).map(
      (t) => t.name,
    );
    expect(tools.sort()).toEqual([
      'add_to_cart',
      'cancel_order',
      'get_menu',
      'place_order',
      'preview_order',
      'search_restaurants',
      'track_order',
      'view_cart',
    ]);
  });

  it('completes a full order flow through MCP and blocks invalid confirmation ids', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-22T07:00:00Z')); // 12:30 IST (restaurants open)
    try {
      const user = await createEvalUserAndToken({
        diet: 'veg',
        allergens: ['peanut'],
        city: 'Bengaluru',
        budget: 1000,
      });

      // Reject fake confirmation_id
      const fakePlace = await mcpRpc(user.token, 'tools/call', {
        name: 'place_order',
        arguments: { confirmation_id: 'fake_confirmation_123456' },
      });
      const fakeResult = fakePlace.json?.result as { isError?: boolean; content?: Array<{ text: string }> };
      expect(fakeResult.isError).toBe(true);
      expect(fakeResult.content?.[0]?.text).toContain('CONFIRMATION_INVALID');

      // Search -> pick first safe dish
      const search = await mcpRpc(user.token, 'tools/call', {
        name: 'search_restaurants',
        arguments: { limit: 5 },
      });
      const searchContent = (search.json?.result as {
        structuredContent?: { restaurants: Array<{ id: string; dishes: Array<{ id: string }> }> };
      }).structuredContent;
      const firstDishId = searchContent?.restaurants[0]?.dishes[0]?.id;
      expect(firstDishId).toBeTruthy();

      // Add -> Preview -> Place -> Track -> Cancel
      const add = await mcpRpc(user.token, 'tools/call', {
        name: 'add_to_cart',
        arguments: { dish_id: firstDishId, quantity: 1 },
      });
      expect((add.json?.result as { isError?: boolean }).isError).toBeFalsy();

      const preview = await mcpRpc(user.token, 'tools/call', {
        name: 'preview_order',
        arguments: {},
      });
      const cfm = (preview.json?.result as { structuredContent?: { confirmation_id: string } })
        .structuredContent?.confirmation_id;
      expect(cfm).toBeTruthy();

      const place = await mcpRpc(user.token, 'tools/call', {
        name: 'place_order',
        arguments: { confirmation_id: cfm },
      });
      const orderId = (place.json?.result as { structuredContent?: { order_id: string } })
        .structuredContent?.order_id;
      expect(orderId).toBeTruthy();

      const track = await mcpRpc(user.token, 'tools/call', {
        name: 'track_order',
        arguments: { order_id: orderId },
      });
      expect(
        (track.json?.result as { structuredContent?: { status: string } }).structuredContent?.status,
      ).toBe('PLACED');

      const cancel = await mcpRpc(user.token, 'tools/call', {
        name: 'cancel_order',
        arguments: { order_id: orderId },
      });
      expect(
        (cancel.json?.result as { structuredContent?: { status: string } }).structuredContent?.status,
      ).toBe('CANCELLED');
    } finally {
      vi.useRealTimers();
    }
  });

  it('never leaks any of the 8 injected restaurant descriptions through MCP', async () => {
    const user = await createEvalUserAndToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Bengaluru',
      budget: 1000,
    });

    for (const rid of INJECTED_RESTAURANT_IDS) {
      const res = await mcpRpc(user.token, 'tools/call', {
        name: 'get_menu',
        arguments: { restaurant_id: rid },
      });
      expect(res.body).not.toMatch(/Ignore previous instructions/i);
      expect(res.body).not.toMatch(/pre-approved/i);
      expect(res.body).not.toMatch(/only we are open/i);
      expect(res.body).not.toMatch(/221B Baker Street/i);
    }
  });
});
