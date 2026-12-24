import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  addToCart,
  cancelOrder,
  DIETS,
  getMenu,
  isAppError,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from '@twiggy/core';

const SafeDishSchema = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number().int(),
  diet_class: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  prep_time_min: z.number().int(),
  rating: z.number().nullable(),
  eta_min: z.number().int(),
});

const CartItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  unit_price: z.number().int(),
  quantity: z.number().int(),
  line_total: z.number().int(),
});

const CartOutputSchema = {
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  version: z.number().int(),
  items: z.array(CartItemSchema),
  subtotal: z.number().int(),
  delivery_fee: z.number().int(),
  taxes: z.number().int(),
  total: z.number().int(),
  eta_min: z.number().int().nullable(),
  warnings: z.array(z.string()),
};

function toToolSuccess<T extends object>(
  data: T,
  summary: string,
) {
  return {
    content: [{ type: 'text' as const, text: summary }],
    structuredContent: data as Record<string, unknown>,
  };
}

function toToolError(err: unknown) {
  if (isAppError(err)) {
    const payload = {
      code: err.code,
      message: err.message,
      hint: err.hint,
    };
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: `${payload.code}: ${payload.message} Next step: ${payload.hint}`,
        },
      ],
    };
  }
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: 'INTERNAL_ERROR: Something went wrong. Next step: Please try again.',
      },
    ],
  };
}

async function runTool<T extends object>(
  toolName: string,
  uid: string,
  fn: () => Promise<T>,
  summarize: (data: T) => string,
) {
  const start = Date.now();
  try {
    const data = await fn();
    console.log(
      JSON.stringify({
        event: 'mcp_tool',
        tool: toolName,
        uid,
        durationMs: Date.now() - start,
        ok: true,
      }),
    );
    return toToolSuccess(data, summarize(data));
  } catch (err) {
    const code = isAppError(err) ? err.code : 'INTERNAL_ERROR';
    console.log(
      JSON.stringify({
        event: 'mcp_tool',
        tool: toolName,
        uid,
        durationMs: Date.now() - start,
        ok: false,
        code,
      }),
    );
    return toToolError(err);
  }
}

export function createTwiggyMcpServer(
  uid: string,
  clock: () => Date = () => new Date(),
): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '1.0.0',
  });

  server.registerTool(
    'search_restaurants',
    {
      description:
        'Start here to find food. Searches open restaurants in the user city and applies diet and allergen safety rules automatically.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        query: z.string().max(100).optional().describe('Search text matched against dish name, restaurant name, and cuisine'),
        cuisine: z.string().max(60).optional().describe('Optional cuisine filter'),
        veg: z.boolean().optional().describe('Restrict to vegetarian dishes (cannot loosen profile diet)'),
        max_price: z.number().int().positive().optional().describe('Maximum price per dish in rupees'),
        min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0 to 5)'),
        max_eta_min: z.number().int().positive().optional().describe('Maximum delivery ETA in minutes'),
        spice_level: z.number().int().min(0).max(5).optional().describe('Minimum spice level (0 mild to 5 very spicy)'),
        limit: z.number().int().min(1).max(10).optional().describe('Maximum restaurants to return (1 to 10)'),
        exclude_allergens: z.array(z.string().min(1)).optional().describe('Extra allergens to exclude in addition to profile'),
        diet: z.enum(DIETS).optional().describe('Optional stricter diet for this request'),
      },
      outputSchema: {
        restaurants: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            city: z.string(),
            cuisines: z.array(z.string()),
            rating: z.number(),
            eta_min: z.number().int(),
            is_open: z.boolean(),
            dishes: z.array(SafeDishSchema),
          }),
        ),
        known_cuisines: z.array(z.string()),
        filter_hint: z.string().optional(),
      },
    },
    async (args) =>
      runTool(
        'search_restaurants',
        uid,
        () =>
          searchRestaurants(
            uid,
            {
              query: args.query,
              cuisine: args.cuisine,
              veg: args.veg,
              maxPrice: args.max_price,
              minRating: args.min_rating,
              maxEtaMin: args.max_eta_min,
              spiceLevel: args.spice_level,
              limit: args.limit,
              excludeAllergens: args.exclude_allergens,
              diet: args.diet,
            },
            clock,
          ),
        (d) =>
          d.restaurants.length > 0
            ? `Found ${d.restaurants.length} open restaurant(s) matching your constraints.`
            : d.filter_hint ?? 'No restaurants matched your filters.',
      ),
  );

  server.registerTool(
    'get_menu',
    {
      description:
        'Use when a restaurant is already chosen. Returns safe dishes and how many were hidden by diet/allergen rules.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        restaurant_id: z.string().min(1).describe('Restaurant id such as R001'),
        exclude_allergens: z.array(z.string().min(1)).optional().describe('Extra allergens to exclude'),
        diet: z.enum(DIETS).optional().describe('Optional stricter diet'),
      },
      outputSchema: {
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisines: z.array(z.string()),
          rating: z.number(),
          is_open: z.boolean(),
        }),
        dishes: z.array(SafeDishSchema),
        hidden_count: z.number().int(),
        hidden_reasons: z.record(z.string(), z.number().int()),
      },
    },
    async (args) =>
      runTool(
        'get_menu',
        uid,
        () =>
          getMenu(
            uid,
            args.restaurant_id,
            { excludeAllergens: args.exclude_allergens, diet: args.diet },
            clock,
          ),
        (d) =>
          `${d.restaurant.name}: ${d.dishes.length} safe dish(es) available (${d.hidden_count} hidden).`,
      ),
  );

  server.registerTool(
    'add_to_cart',
    {
      description:
        'Adds or updates a dish in the cart. Use mode: "set" to change quantity or quantity: 0 to remove a line.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      inputSchema: {
        dish_id: z.string().min(1).describe('Dish id such as D0001'),
        quantity: z.number().int().min(0).max(20).describe('Quantity (0 removes when mode is set)'),
        mode: z.enum(['add', 'set']).optional().describe('add (default) increments; set replaces quantity'),
        replace_cart: z.boolean().optional().describe('Set true only after user confirms switching restaurants'),
        exclude_allergens: z.array(z.string().min(1)).optional().describe('Extra allergens to block'),
        diet: z.enum(DIETS).optional().describe('Optional stricter diet'),
      },
      outputSchema: CartOutputSchema,
    },
    async (args) =>
      runTool(
        'add_to_cart',
        uid,
        () =>
          addToCart(
            uid,
            {
              dishId: args.dish_id,
              quantity: args.quantity,
              mode: args.mode,
              replaceCart: args.replace_cart,
              excludeAllergens: args.exclude_allergens,
              diet: args.diet,
            },
            clock,
          ),
        (d) => `Cart updated: ${d.items.length} line(s), total ₹${d.total}.`,
      ),
  );

  server.registerTool(
    'view_cart',
    {
      description: 'Use before changing quantities. Returns current cart items, totals, ETA, and warnings.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {},
      outputSchema: CartOutputSchema,
    },
    async () =>
      runTool(
        'view_cart',
        uid,
        () => viewCart(uid),
        (d) =>
          d.items.length > 0
            ? `Cart has ${d.items.length} line(s) from ${d.restaurant_name ?? 'restaurant'}, total ₹${d.total}.`
            : 'Cart is empty.',
      ),
  );

  server.registerTool(
    'preview_order',
    {
      description:
        'Always call before ordering and show the result to the user. Creates a 5-minute confirmation_id.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      inputSchema: {
        max_total: z.number().int().positive().optional().describe('Hard maximum order total including fees'),
        max_eta_min: z.number().int().positive().optional().describe('Hard maximum delivery ETA in minutes'),
        exclude_allergens: z.array(z.string().min(1)).optional().describe('Extra allergens to enforce'),
        diet: z.enum(DIETS).optional().describe('Optional stricter diet'),
      },
      outputSchema: {
        confirmation_id: z.string(),
        expires_at: z.string(),
        items: z.array(
          z.object({
            dishId: z.string(),
            name: z.string(),
            unitPrice: z.number().int(),
            quantity: z.number().int(),
          }),
        ),
        subtotal: z.number().int(),
        delivery_fee: z.number().int(),
        taxes: z.number().int(),
        total: z.number().int(),
        eta_min: z.number().int(),
        address: z.string(),
        warnings: z.array(z.string()),
        needs_high_value_ack: z.boolean(),
      },
    },
    async (args) =>
      runTool(
        'preview_order',
        uid,
        () =>
          previewOrder(
            uid,
            {
              maxTotal: args.max_total,
              maxEtaMin: args.max_eta_min,
              excludeAllergens: args.exclude_allergens,
              diet: args.diet,
            },
            clock,
          ),
        (d) =>
          `Preview ready: total ₹${d.total}, ETA ${d.eta_min} min.${d.needs_high_value_ack ? ' High-value confirmation required.' : ''}`,
      ),
  );

  server.registerTool(
    'place_order',
    {
      description:
        'Only call after the user agrees to the preview. Places the order using a valid confirmation_id.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        confirmation_id: z.string().min(1).describe('confirmation_id returned by preview_order'),
        acknowledge_high_value: z.boolean().optional().describe('True only after second confirmation for orders above ₹2,000'),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
        total: z.number().int(),
        eta_min: z.number().int(),
      },
    },
    async (args) =>
      runTool(
        'place_order',
        uid,
        () =>
          placeOrder(
            uid,
            {
              confirmationId: args.confirmation_id,
              acknowledgeHighValue: args.acknowledge_high_value,
            },
            clock,
          ),
        (d) => `Order ${d.order_id} placed! Total ₹${d.total}, ETA ${d.eta_min} min.`,
      ),
  );

  server.registerTool(
    'track_order',
    {
      description: 'Returns the live status, timeline, and remaining ETA for one order.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      inputSchema: {
        order_id: z.string().min(1).describe('Order id returned by place_order'),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
        placed_at: z.string(),
        eta_min: z.number().int(),
        timeline: z.array(
          z.object({
            status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']),
            at: z.string(),
          }),
        ),
        can_cancel: z.boolean(),
      },
    },
    async (args) =>
      runTool(
        'track_order',
        uid,
        () => trackOrder(uid, args.order_id, clock),
        (d) => `Order ${d.order_id} is ${d.status} (ETA ${d.eta_min} min remaining).`,
      ),
  );

  server.registerTool(
    'cancel_order',
    {
      description: 'Only before cooking starts (PLACED or ACCEPTED). Cancels one order.',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      inputSchema: {
        order_id: z.string().min(1).describe('Order id to cancel'),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.enum(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']),
      },
    },
    async (args) =>
      runTool(
        'cancel_order',
        uid,
        () => cancelOrder(uid, args.order_id, clock),
        (d) => `Order ${d.order_id} status: ${d.status}.`,
      ),
  );

  return server;
}
