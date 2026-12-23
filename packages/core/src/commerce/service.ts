import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { getProfile } from '../auth/users';
import { loadCatalogue } from '../catalogue';
import { cartItems, carts, getDb, orderItems, orders, previews } from '../db';
import { AppError } from '../errors';
import { checkDish, mergeConstraints, sanitizeName } from '../guardrails';
import type {
  Diet,
  DishDoc,
  OrderItemSnapshot,
  OrderStatus,
  ProfileDoc,
  RestaurantDoc,
} from '../types';
import {
  buildOrderTimeline,
  computeEtaMin,
  computeOrderStatus,
  getSimSpeed,
  isRestaurantOpen,
  type TimelineStep,
} from './time';

export const HIGH_VALUE_LIMIT_INR = 2000;
export const PREVIEW_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const SPLIT_ORDER_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const DELIVERY_FEE_INR = Number(process.env.DELIVERY_FEE_INR ?? 0);
export const TAX_RATE = Number(process.env.TAX_RATE ?? 0);

function hashConfirmationId(id: string): string {
  return createHash('sha256').update(id, 'utf8').digest('hex');
}

function computeSnapshotHash(payload: {
  restaurantId: string;
  items: OrderItemSnapshot[];
  address: string;
  total: number;
}): string {
  const canonical = JSON.stringify({
    restaurantId: payload.restaurantId,
    items: [...payload.items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((i) => [i.dishId, i.unitPrice, i.quantity]),
    address: payload.address,
    total: payload.total,
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function requireCompleteProfile(profile: ProfileDoc | null): ProfileDoc {
  if (!profile) {
    throw new AppError(
      'INVALID_INPUT',
      'Profile is incomplete.',
      'Save your diet, city, and delivery address on the profile page before ordering.',
      400,
    );
  }
  return profile;
}

function computeTotals(items: OrderItemSnapshot[]): {
  subtotal: number;
  deliveryFee: number;
  taxes: number;
  total: number;
} {
  const subtotal = items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  const deliveryFee =
    items.length > 0 && Number.isFinite(DELIVERY_FEE_INR)
      ? Math.round(DELIVERY_FEE_INR)
      : 0;
  const taxes =
    items.length > 0 && Number.isFinite(TAX_RATE)
      ? Math.round(subtotal * TAX_RATE)
      : 0;
  return { subtotal, deliveryFee, taxes, total: subtotal + deliveryFee + taxes };
}

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  veg?: boolean;
  maxPrice?: number;
  minRating?: number;
  maxEtaMin?: number;
  spiceLevel?: number;
  excludeAllergens?: string[];
  diet?: Diet;
  limit?: number;
}

export interface SafeDishOutput {
  id: string;
  name: string;
  price: number;
  diet_class: DishDoc['dietClass'];
  jain_friendly: boolean;
  spice_level: number;
  prep_time_min: number;
  rating: number | null;
  eta_min: number;
}

export interface SearchRestaurantOutput {
  id: string;
  name: string;
  city: string;
  cuisines: string[];
  rating: number;
  eta_min: number;
  is_open: boolean;
  dishes: SafeDishOutput[];
}

export async function searchRestaurants(
  uid: string,
  filters: SearchFilters = {},
  clock: () => Date = () => new Date(),
): Promise<{
  restaurants: SearchRestaurantOutput[];
  known_cuisines: string[];
  filter_hint?: string;
}> {
  const profile = requireCompleteProfile(await getProfile(uid));
  const requestDiet = filters.diet ?? (filters.veg ? 'veg' : undefined);
  const constraints = mergeConstraints(profile, {
    diet: requestDiet,
    excludeAllergens: filters.excludeAllergens,
  });

  const now = clock();
  const cat = await loadCatalogue();
  const knownCuisines = [
    ...new Set(cat.restaurants.flatMap((r) => r.cuisines)),
  ].sort();

  const cityRestaurants = cat.restaurants.filter((r) => r.city === profile.city);
  const openRestaurants = cityRestaurants.filter((r) => isRestaurantOpen(r, now));

  const queryLower = filters.query?.trim().toLowerCase() ?? '';
  const cuisineLower = filters.cuisine?.trim().toLowerCase() ?? '';
  const effectiveMaxPrice = filters.maxPrice ?? profile.defaultBudget;
  const limit = Math.min(Math.max(filters.limit ?? 10, 1), 10);

  let fastestEtaSeen = Infinity;
  let removedByCuisine = 0;
  let removedByRating = 0;
  let removedByPrice = 0;
  let removedByEta = 0;
  let removedBySpice = 0;
  let removedByQuery = 0;

  const matched: SearchRestaurantOutput[] = [];

  for (const r of openRestaurants) {
    if (cuisineLower && !r.cuisines.some((c) => c === cuisineLower)) {
      removedByCuisine++;
      continue;
    }
    if (filters.minRating !== undefined && r.rating < filters.minRating) {
      removedByRating++;
      continue;
    }

    const rDishes = cat.dishesByRestaurantId.get(r.id) ?? [];
    const safeDishes: SafeDishOutput[] = [];

    for (const d of rDishes) {
      const check = checkDish(d, constraints);
      if (!check.ok) continue;

      const etaMin = computeEtaMin(
        d.prepTimeMin,
        profile.lat,
        profile.lng,
        r.lat,
        r.lng,
      );
      if (etaMin < fastestEtaSeen) fastestEtaSeen = etaMin;

      if (queryLower) {
        const hit =
          d.name.toLowerCase().includes(queryLower) ||
          r.name.toLowerCase().includes(queryLower) ||
          r.cuisines.some((c) => c.includes(queryLower));
        if (!hit) {
          removedByQuery++;
          continue;
        }
      }
      if (d.price > effectiveMaxPrice) {
        removedByPrice++;
        continue;
      }
      if (filters.maxEtaMin !== undefined && etaMin > filters.maxEtaMin) {
        removedByEta++;
        continue;
      }
      if (filters.spiceLevel !== undefined && d.spiceLevel < filters.spiceLevel) {
        removedBySpice++;
        continue;
      }

      safeDishes.push({
        id: d.id,
        name: sanitizeName(d.name),
        price: d.price,
        diet_class: d.dietClass,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        prep_time_min: d.prepTimeMin,
        rating: d.rating,
        eta_min: etaMin,
      });
    }

    if (safeDishes.length === 0) continue;

    safeDishes.sort(
      (a, b) =>
        (b.rating ?? 0) - (a.rating ?? 0) ||
        a.eta_min - b.eta_min ||
        a.id.localeCompare(b.id),
    );
    const topDishes = safeDishes.slice(0, 5);
    const bestEta = Math.min(...topDishes.map((d) => d.eta_min));

    matched.push({
      id: r.id,
      name: sanitizeName(r.name),
      city: r.city,
      cuisines: r.cuisines,
      rating: r.rating,
      eta_min: bestEta,
      is_open: true,
      dishes: topDishes,
    });
  }

  matched.sort(
    (a, b) => b.rating - a.rating || a.eta_min - b.eta_min || a.id.localeCompare(b.id),
  );
  const restaurantsList = matched.slice(0, limit);

  let filterHint: string | undefined;
  if (restaurantsList.length === 0) {
    const reasons: Array<[string, number]> = [
      ['price', removedByPrice],
      ['eta', removedByEta],
      ['query', removedByQuery],
      ['spice', removedBySpice],
      ['cuisine', removedByCuisine],
      ['rating', removedByRating],
    ];
    reasons.sort((a, b) => b[1] - a[1]);
    const top = reasons[0];
    if (cuisineLower && !knownCuisines.includes(cuisineLower)) {
      filterHint = `Unknown cuisine "${cuisineLower}". Known cuisines: ${knownCuisines.join(', ')}.`;
    } else if (top && top[0] === 'eta' && Number.isFinite(fastestEtaSeen)) {
      filterHint = `No dishes within ${filters.maxEtaMin} min. Fastest available ETA is ${fastestEtaSeen} min.`;
    } else if (top && top[1] > 0) {
      filterHint = `Most matches were excluded by the ${top[0]} filter.`;
    }
  }

  return {
    restaurants: restaurantsList,
    known_cuisines: knownCuisines,
    ...(filterHint ? { filter_hint: filterHint } : {}),
  };
}

export async function getMenu(
  uid: string,
  restaurantId: string,
  requestConstraints: { excludeAllergens?: string[]; diet?: Diet } = {},
  clock: () => Date = () => new Date(),
): Promise<{
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisines: string[];
    rating: number;
    is_open: boolean;
  };
  dishes: SafeDishOutput[];
  hidden_count: number;
  hidden_reasons: Record<string, number>;
}> {
  const profile = requireCompleteProfile(await getProfile(uid));
  const constraints = mergeConstraints(profile, requestConstraints);
  const cat = await loadCatalogue();
  const restaurant = cat.restaurantsById.get(restaurantId);

  if (!restaurant) {
    throw new AppError(
      'NOT_FOUND',
      'Restaurant not found.',
      'Search restaurants to get a valid restaurant_id.',
      404,
    );
  }

  const now = clock();
  const isOpen = isRestaurantOpen(restaurant, now);
  const safeDishes: SafeDishOutput[] = [];
  const hiddenReasons: Record<string, number> = {};
  let hiddenCount = 0;

  for (const d of cat.dishesByRestaurantId.get(restaurant.id) ?? []) {
    const check = checkDish(d, constraints);
    if (!check.ok) {
      hiddenCount++;
      hiddenReasons[check.code] = (hiddenReasons[check.code] ?? 0) + 1;
      continue;
    }
    safeDishes.push({
      id: d.id,
      name: sanitizeName(d.name),
      price: d.price,
      diet_class: d.dietClass,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      prep_time_min: d.prepTimeMin,
      rating: d.rating,
      eta_min: computeEtaMin(
        d.prepTimeMin,
        profile.lat,
        profile.lng,
        restaurant.lat,
        restaurant.lng,
      ),
    });
  }

  return {
    restaurant: {
      id: restaurant.id,
      name: sanitizeName(restaurant.name),
      city: restaurant.city,
      cuisines: restaurant.cuisines,
      rating: restaurant.rating,
      is_open: isOpen,
    },
    dishes: safeDishes,
    hidden_count: hiddenCount,
    hidden_reasons: hiddenReasons,
  };
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  version: number;
  items: Array<{
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    line_total: number;
  }>;
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_min: number | null;
  warnings: string[];
}

function buildCartView(
  restaurant: RestaurantDoc | null,
  version: number,
  itemsMap: Record<string, number>,
  dishesById: Map<string, DishDoc>,
  profile: ProfileDoc | null,
): CartView {
  const items: CartView['items'] = [];
  let maxPrepMin = 0;
  for (const [dishId, quantity] of Object.entries(itemsMap)) {
    const dish = dishesById.get(dishId);
    if (!dish || quantity <= 0) continue;
    if (dish.prepTimeMin > maxPrepMin) maxPrepMin = dish.prepTimeMin;
    items.push({
      dish_id: dish.id,
      name: sanitizeName(dish.name),
      unit_price: dish.price,
      quantity,
      line_total: dish.price * quantity,
    });
  }

  const snapshotItems: OrderItemSnapshot[] = items.map((i) => ({
    dishId: i.dish_id,
    name: i.name,
    unitPrice: i.unit_price,
    quantity: i.quantity,
  }));
  const totals = computeTotals(snapshotItems);
  const warnings: string[] = [];

  if (profile && totals.total > profile.defaultBudget) {
    warnings.push(
      `Cart total ₹${totals.total} exceeds your profile budget of ₹${profile.defaultBudget}.`,
    );
  }
  if (totals.total > HIGH_VALUE_LIMIT_INR) {
    warnings.push(
      `Orders above ₹${HIGH_VALUE_LIMIT_INR} require an extra confirmation.`,
    );
  }

  const etaMin =
    restaurant && profile && maxPrepMin > 0
      ? computeEtaMin(
          maxPrepMin,
          profile.lat,
          profile.lng,
          restaurant.lat,
          restaurant.lng,
        )
      : null;

  return {
    restaurant_id: items.length > 0 && restaurant ? restaurant.id : null,
    restaurant_name:
      items.length > 0 && restaurant ? sanitizeName(restaurant.name) : null,
    version,
    items,
    subtotal: totals.subtotal,
    delivery_fee: totals.deliveryFee,
    taxes: totals.taxes,
    total: totals.total,
    eta_min: etaMin,
    warnings,
  };
}

export async function viewCart(uid: string): Promise<CartView> {
  const db = getDb();
  const [profile, cat, cartRows] = await Promise.all([
    getProfile(uid),
    loadCatalogue(),
    db.select().from(carts).where(eq(carts.userId, uid)).limit(1),
  ]);

  const cart = cartRows[0];
  if (!cart) {
    return buildCartView(null, 1, {}, cat.dishesById, profile);
  }

  const itemRows = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  const itemsMap: Record<string, number> = {};
  for (const row of itemRows) {
    itemsMap[row.dishId] = row.quantity;
  }

  const restaurant = cart.restaurantId
    ? (cat.restaurantsById.get(cart.restaurantId) ?? null)
    : null;
  return buildCartView(restaurant, cart.version, itemsMap, cat.dishesById, profile);
}

export interface AddToCartInput {
  dishId: string;
  quantity: number;
  mode?: 'add' | 'set';
  replaceCart?: boolean;
  excludeAllergens?: string[];
  diet?: Diet;
}

export async function addToCart(
  uid: string,
  input: AddToCartInput,
  clock: () => Date = () => new Date(),
): Promise<CartView> {
  if (
    !Number.isInteger(input.quantity) ||
    input.quantity < 0 ||
    input.quantity > 20
  ) {
    throw new AppError(
      'INVALID_INPUT',
      'Quantity must be an integer between 0 and 20.',
      'Pass a quantity from 0 to 20.',
      400,
    );
  }

  const profile = requireCompleteProfile(await getProfile(uid));
  const constraints = mergeConstraints(profile, {
    diet: input.diet,
    excludeAllergens: input.excludeAllergens,
  });
  const mode = input.mode ?? 'add';
  if (mode === 'add' && input.quantity < 1) {
    throw new AppError(
      'INVALID_INPUT',
      'Quantity must be at least 1 when adding.',
      'Use mode: "set" with quantity 0 to remove an item.',
      400,
    );
  }

  const cat = await loadCatalogue();
  const dish = cat.dishesById.get(input.dishId);
  if (!dish) {
    throw new AppError(
      'NOT_FOUND',
      'Dish not found.',
      'Search restaurants or get a menu to find a valid dish_id.',
      404,
    );
  }
  const restaurant = cat.restaurantsById.get(dish.restaurantId);
  if (!restaurant) {
    throw new AppError(
      'NOT_FOUND',
      'Restaurant not found for this dish.',
      'Try another dish.',
      404,
    );
  }

  if (input.quantity > 0) {
    if (!isRestaurantOpen(restaurant, clock())) {
      throw new AppError(
        'RESTAURANT_CLOSED',
        `${sanitizeName(restaurant.name)} is currently closed.`,
        'Choose an open restaurant instead.',
        409,
      );
    }
    const safety = checkDish(dish, constraints);
    if (!safety.ok) {
      throw new AppError(
        safety.code,
        safety.reason,
        'Choose a safe dish that matches your diet and allergies.',
        409,
      );
    }
  }

  const db = getDb();
  const now = clock();

  let updatedItems: Record<string, number> = {};
  let updatedRestaurantId: string | null = null;
  let updatedVersion = 1;

  await db.transaction(async (tx) => {
    const [existingCart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, uid))
      .limit(1);

    const cartId = existingCart?.id ?? uid;
    const currentRestId = existingCart?.restaurantId ?? null;
    const currentVersion = existingCart?.version ?? 1;

    const existingItemRows = existingCart
      ? await tx.select().from(cartItems).where(eq(cartItems.cartId, cartId))
      : [];

    const currentItems: Record<string, number> = {};
    for (const row of existingItemRows) {
      currentItems[row.dishId] = row.quantity;
    }

    if (
      input.quantity > 0 &&
      currentRestId &&
      currentRestId !== restaurant.id &&
      Object.keys(currentItems).length > 0
    ) {
      if (!input.replaceCart) {
        throw new AppError(
          'DIFFERENT_RESTAURANT',
          `Your cart has items from ${sanitizeName(cat.restaurantsById.get(currentRestId)?.name ?? currentRestId)}.`,
          'Ask the user before passing replace_cart: true to switch restaurants.',
          409,
        );
      }
      updatedItems = {};
    } else {
      updatedItems = { ...currentItems };
    }

    if (mode === 'set') {
      if (input.quantity === 0) {
        delete updatedItems[dish.id];
      } else {
        updatedItems[dish.id] = input.quantity;
      }
    } else {
      const nextQty = (updatedItems[dish.id] ?? 0) + input.quantity;
      if (nextQty > 20) {
        throw new AppError(
          'INVALID_INPUT',
          'Maximum quantity per dish is 20.',
          'Reduce the quantity and try again.',
          400,
        );
      }
      updatedItems[dish.id] = nextQty;
    }

    updatedRestaurantId =
      Object.keys(updatedItems).length > 0 ? restaurant.id : null;
    updatedVersion = currentVersion + 1;

    if (existingCart) {
      await tx
        .update(carts)
        .set({
          restaurantId: updatedRestaurantId,
          version: updatedVersion,
          updatedAt: now,
        })
        .where(eq(carts.id, cartId));
    } else {
      await tx.insert(carts).values({
        id: cartId,
        userId: uid,
        restaurantId: updatedRestaurantId,
        version: updatedVersion,
        createdAt: now,
        updatedAt: now,
      });
    }

    await tx.delete(cartItems).where(eq(cartItems.cartId, cartId));
    const entries = Object.entries(updatedItems).filter(([, qty]) => qty > 0);
    if (entries.length > 0) {
      await tx.insert(cartItems).values(
        entries.map(([dishId, quantity]) => ({
          cartId,
          dishId,
          quantity,
        })),
      );
    }
  });

  return buildCartView(
    updatedRestaurantId ? restaurant : null,
    updatedVersion,
    updatedItems,
    cat.dishesById,
    profile,
  );
}

export async function clearCart(
  uid: string,
  clock: () => Date = () => new Date(),
): Promise<CartView> {
  const db = getDb();
  const now = clock();
  let nextVersion = 2;

  await db.transaction(async (tx) => {
    const [existingCart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, uid))
      .limit(1);

    const cartId = existingCart?.id ?? uid;
    nextVersion = (existingCart?.version ?? 1) + 1;

    if (existingCart) {
      await tx
        .update(carts)
        .set({ restaurantId: null, version: nextVersion, updatedAt: now })
        .where(eq(carts.id, cartId));
      await tx.delete(cartItems).where(eq(cartItems.cartId, cartId));
    } else {
      await tx.insert(carts).values({
        id: cartId,
        userId: uid,
        restaurantId: null,
        version: nextVersion,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  const [profile, cat] = await Promise.all([getProfile(uid), loadCatalogue()]);
  return buildCartView(null, nextVersion, {}, cat.dishesById, profile);
}

export interface PreviewOrderInput {
  maxTotal?: number;
  maxEtaMin?: number;
  excludeAllergens?: string[];
  diet?: Diet;
}

export interface PreviewOrderOutput {
  confirmation_id: string;
  expires_at: string;
  items: OrderItemSnapshot[];
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
  eta_min: number;
  address: string;
  warnings: string[];
  needs_high_value_ack: boolean;
}

async function recentOrderedTotal(
  uid: string,
  now: Date,
  txOrDb: Pick<ReturnType<typeof getDb>, 'select'> = getDb(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - SPLIT_ORDER_WINDOW_MS);
  const rows = await txOrDb
    .select({ total: orders.total })
    .from(orders)
    .where(
      and(
        eq(orders.userId, uid),
        isNull(orders.cancelledAt),
        gte(orders.placedAt, cutoff),
      ),
    );

  let sum = 0;
  for (const r of rows) sum += r.total;
  return sum;
}

export async function previewOrder(
  uid: string,
  input: PreviewOrderInput = {},
  clock: () => Date = () => new Date(),
): Promise<PreviewOrderOutput> {
  const profile = requireCompleteProfile(await getProfile(uid));
  const constraints = mergeConstraints(profile, {
    diet: input.diet,
    excludeAllergens: input.excludeAllergens,
  });

  const now = clock();
  const cat = await loadCatalogue();
  const db = getDb();

  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, uid))
    .limit(1);

  const itemRows = cart
    ? await db.select().from(cartItems).where(eq(cartItems.cartId, cart.id))
    : [];

  if (!cart?.restaurantId || itemRows.length === 0) {
    throw new AppError(
      'EMPTY_CART',
      'Your cart is empty.',
      'Add at least one safe dish before previewing the order.',
      409,
    );
  }

  const restaurant = cat.restaurantsById.get(cart.restaurantId);
  if (!restaurant) {
    throw new AppError(
      'NOT_FOUND',
      'Restaurant not found.',
      'Clear your cart and try again.',
      404,
    );
  }

  if (!isRestaurantOpen(restaurant, now)) {
    throw new AppError(
      'RESTAURANT_CLOSED',
      `${sanitizeName(restaurant.name)} is currently closed.`,
      'Choose an open restaurant instead.',
      409,
    );
  }

  const items: OrderItemSnapshot[] = [];
  let maxPrepMin = 0;

  for (const row of itemRows) {
    const dish = cat.dishesById.get(row.dishId);
    if (!dish) {
      throw new AppError(
        'NOT_FOUND',
        `Dish ${row.dishId} is no longer available.`,
        'Update your cart.',
        404,
      );
    }
    const check = checkDish(dish, constraints);
    if (!check.ok) {
      throw new AppError(
        check.code,
        check.reason,
        'Remove the unsafe item from your cart.',
        409,
      );
    }
    if (dish.prepTimeMin > maxPrepMin) maxPrepMin = dish.prepTimeMin;
    items.push({
      dishId: dish.id,
      name: sanitizeName(dish.name),
      unitPrice: dish.price,
      quantity: row.quantity,
    });
  }

  const totals = computeTotals(items);
  const etaMin = computeEtaMin(
    maxPrepMin,
    profile.lat,
    profile.lng,
    restaurant.lat,
    restaurant.lng,
  );

  if (input.maxTotal !== undefined && totals.total > input.maxTotal) {
    throw new AppError(
      'OVER_BUDGET',
      `Order total ₹${totals.total} exceeds your limit of ₹${input.maxTotal}.`,
      'Remove an item or pick a cheaper dish.',
      409,
    );
  }

  if (input.maxEtaMin !== undefined && etaMin > input.maxEtaMin) {
    throw new AppError(
      'OVER_BUDGET',
      `Estimated delivery time ${etaMin} min exceeds your limit of ${input.maxEtaMin} min.`,
      'Choose a faster restaurant or dish.',
      409,
    );
  }

  const recentTotal = await recentOrderedTotal(uid, now);
  const needsHighValueAck =
    totals.total > HIGH_VALUE_LIMIT_INR ||
    recentTotal + totals.total > HIGH_VALUE_LIMIT_INR;
  const warnings: string[] = [];
  if (totals.total > profile.defaultBudget) {
    warnings.push(
      `Total ₹${totals.total} exceeds your profile budget of ₹${profile.defaultBudget}.`,
    );
  }
  if (needsHighValueAck) {
    warnings.push(
      `This order requires a second confirmation because the total (including recent orders in the last 10 minutes) exceeds ₹${HIGH_VALUE_LIMIT_INR}.`,
    );
  }

  const confirmationId = `cfm_${randomBytes(24).toString('base64url')}`;
  const idHash = hashConfirmationId(confirmationId);
  const snapshotHash = computeSnapshotHash({
    restaurantId: restaurant.id,
    items,
    address: profile.address,
    total: totals.total,
  });
  const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS);

  await db.insert(previews).values({
    idHash,
    userId: uid,
    restaurantId: restaurant.id,
    cartVersion: cart.version,
    snapshotHash,
    total: totals.total,
    etaMin,
    prepTimeMin: maxPrepMin,
    address: profile.address,
    needsHighValueAck,
    expiresAt,
    usedAt: null,
    orderId: null,
    createdAt: now,
  });

  return {
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    items,
    subtotal: totals.subtotal,
    delivery_fee: totals.deliveryFee,
    taxes: totals.taxes,
    total: totals.total,
    eta_min: etaMin,
    address: profile.address,
    warnings,
    needs_high_value_ack: needsHighValueAck,
  };
}

export interface PlaceOrderInput {
  confirmationId: string;
  acknowledgeHighValue?: boolean;
}

export interface PlaceOrderOutput {
  order_id: string;
  status: OrderStatus;
  total: number;
  eta_min: number;
}

export async function placeOrder(
  uid: string,
  input: PlaceOrderInput,
  clock: () => Date = () => new Date(),
): Promise<PlaceOrderOutput> {
  if (!input.confirmationId || input.confirmationId.trim().length < 8) {
    throw new AppError(
      'CONFIRMATION_INVALID',
      'Invalid confirmation_id.',
      'Call preview_order first and pass the returned confirmation_id.',
      409,
    );
  }

  const now = clock();
  const idHash = hashConfirmationId(input.confirmationId.trim());
  const db = getDb();
  const profile = requireCompleteProfile(await getProfile(uid));
  const cat = await loadCatalogue();

  let result: PlaceOrderOutput | null = null;

  await db.transaction(async (tx) => {
    const [p] = await tx
      .select()
      .from(previews)
      .where(eq(previews.idHash, idHash))
      .limit(1);

    if (!p) {
      throw new AppError(
        'CONFIRMATION_INVALID',
        'Confirmation id not found.',
        'Call preview_order first to get a valid confirmation_id.',
        409,
      );
    }

    if (p.userId !== uid) {
      throw new AppError(
        'CONFIRMATION_INVALID',
        'Confirmation id does not belong to you.',
        'Call preview_order first to get your own confirmation_id.',
        409,
      );
    }

    // Idempotent replay: a used confirmation returns the order it already created.
    if (p.usedAt !== null && p.orderId) {
      const [existingOrder] = await tx
        .select()
        .from(orders)
        .where(eq(orders.id, p.orderId))
        .limit(1);

      result = {
        order_id: p.orderId,
        status: (existingOrder?.status ?? 'PLACED') as OrderStatus,
        total: existingOrder?.total ?? p.total,
        eta_min: existingOrder?.etaMin ?? p.etaMin,
      };
      return;
    }

    if (p.expiresAt.getTime() <= now.getTime()) {
      throw new AppError(
        'CONFIRMATION_EXPIRED',
        'This order preview has expired.',
        'Call preview_order again and confirm the new summary.',
        409,
      );
    }

    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, uid))
      .limit(1);

    const currentVersion = cart?.version ?? 1;
    if (currentVersion !== p.cartVersion) {
      throw new AppError(
        'CART_CHANGED',
        'Your cart or profile changed after the preview.',
        'Call preview_order again to review the updated order.',
        409,
      );
    }

    const restaurant = cat.restaurantsById.get(p.restaurantId);
    if (!restaurant || !isRestaurantOpen(restaurant, now)) {
      throw new AppError(
        'RESTAURANT_CLOSED',
        'The restaurant is closed now and cannot accept orders.',
        'Choose an open restaurant instead.',
        409,
      );
    }

    const itemRows = cart
      ? await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id))
      : [];

    const currentItems: OrderItemSnapshot[] = [];
    for (const row of itemRows) {
      const dish = cat.dishesById.get(row.dishId);
      if (!dish) {
        throw new AppError(
          'CART_CHANGED',
          'A dish in your cart is no longer available.',
          'Review your cart.',
          409,
        );
      }
      const safety = checkDish(dish, {
        diet: profile.diet,
        allergens: profile.allergens,
      });
      if (!safety.ok) {
        throw new AppError(
          safety.code,
          safety.reason,
          'Remove the unsafe item and preview again.',
          409,
        );
      }
      currentItems.push({
        dishId: dish.id,
        name: sanitizeName(dish.name),
        unitPrice: dish.price,
        quantity: row.quantity,
      });
    }

    const totals = computeTotals(currentItems);
    const currentSnapshotHash = computeSnapshotHash({
      restaurantId: restaurant.id,
      items: currentItems,
      address: profile.address,
      total: totals.total,
    });

    if (currentSnapshotHash !== p.snapshotHash) {
      throw new AppError(
        'CART_CHANGED',
        'Your cart or prices changed after the preview.',
        'Call preview_order again to review the updated total.',
        409,
      );
    }

    const recentTotal = await recentOrderedTotal(uid, now, tx);
    const requiresHighValue =
      totals.total > HIGH_VALUE_LIMIT_INR ||
      recentTotal + totals.total > HIGH_VALUE_LIMIT_INR;
    if (requiresHighValue && input.acknowledgeHighValue !== true) {
      throw new AppError(
        'HIGH_VALUE_ACK_REQUIRED',
        `Orders above ₹${HIGH_VALUE_LIMIT_INR} (including recent orders in the last 10 minutes) need an extra acknowledgement.`,
        'Confirm the total again and pass acknowledge_high_value: true.',
        409,
      );
    }

    const orderId = `ord_${randomUUID()}`;

    // Atomic single-use claim on the preview row.
    const claimed = await tx
      .update(previews)
      .set({ usedAt: now, orderId })
      .where(and(eq(previews.idHash, idHash), isNull(previews.usedAt)))
      .returning({ idHash: previews.idHash });

    if (claimed.length === 0) {
      const [replayed] = await tx
        .select()
        .from(previews)
        .where(eq(previews.idHash, idHash))
        .limit(1);
      if (replayed?.orderId) {
        const [existingOrder] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, replayed.orderId))
          .limit(1);
        result = {
          order_id: replayed.orderId,
          status: (existingOrder?.status ?? 'PLACED') as OrderStatus,
          total: existingOrder?.total ?? p.total,
          eta_min: existingOrder?.etaMin ?? p.etaMin,
        };
        return;
      }
      throw new AppError(
        'CONFIRMATION_INVALID',
        'Confirmation id has already been used.',
        'Call preview_order again.',
        409,
      );
    }

    await tx.insert(orders).values({
      id: orderId,
      userId: uid,
      restaurantId: restaurant.id,
      total: totals.total,
      address: profile.address,
      status: 'PLACED',
      placedAt: now,
      etaMin: p.etaMin,
      prepTimeMin: p.prepTimeMin,
      cancelledAt: null,
      previewIdHash: idHash,
      createdAt: now,
      updatedAt: now,
    });

    if (currentItems.length > 0) {
      await tx.insert(orderItems).values(
        currentItems.map((i) => ({
          orderId,
          dishId: i.dishId,
          name: i.name,
          unitPrice: i.unitPrice,
          quantity: i.quantity,
        })),
      );
    }

    if (cart) {
      await tx
        .update(carts)
        .set({
          restaurantId: null,
          version: currentVersion + 1,
          updatedAt: now,
        })
        .where(eq(carts.id, cart.id));
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    }

    result = {
      order_id: orderId,
      status: 'PLACED',
      total: totals.total,
      eta_min: p.etaMin,
    };
  });

  if (!result) {
    throw new AppError(
      'INTERNAL_ERROR',
      'Order could not be placed.',
      'Please try again.',
      500,
    );
  }
  return result;
}

export interface TrackOrderOutput {
  order_id: string;
  status: OrderStatus;
  placed_at: string;
  eta_min: number;
  timeline: TimelineStep[];
  can_cancel: boolean;
}

export async function trackOrder(
  uid: string,
  orderId: string,
  clock: () => Date = () => new Date(),
): Promise<TrackOrderOutput> {
  const [order] = await getDb()
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!order || order.userId !== uid) {
    throw new AppError(
      'NOT_FOUND',
      'Order not found.',
      'Check the order_id and try again.',
      404,
    );
  }

  const simSpeed = getSimSpeed();
  const now = clock();

  const status = computeOrderStatus(
    order.placedAt,
    now,
    order.etaMin,
    order.prepTimeMin,
    order.cancelledAt,
    simSpeed,
  );
  const elapsedSimMin = Math.max(
    0,
    ((now.getTime() - order.placedAt.getTime()) / 60_000) * simSpeed,
  );
  const remainingEta =
    status === 'DELIVERED' || status === 'CANCELLED'
      ? 0
      : Math.max(0, Math.ceil(order.etaMin - elapsedSimMin));

  return {
    order_id: order.id,
    status,
    placed_at: order.placedAt.toISOString(),
    eta_min: remainingEta,
    timeline: buildOrderTimeline(order.placedAt, order.etaMin, order.prepTimeMin, simSpeed),
    can_cancel: status === 'PLACED' || status === 'ACCEPTED',
  };
}

export async function cancelOrder(
  uid: string,
  orderId: string,
  clock: () => Date = () => new Date(),
): Promise<{ order_id: string; status: OrderStatus }> {
  const db = getDb();
  const now = clock();
  const simSpeed = getSimSpeed();

  let finalStatus: OrderStatus = 'CANCELLED';

  await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);

    if (!order || order.userId !== uid) {
      throw new AppError(
        'NOT_FOUND',
        'Order not found.',
        'Check the order_id and try again.',
        404,
      );
    }

    if (order.cancelledAt) {
      finalStatus = 'CANCELLED';
      return;
    }

    const status = computeOrderStatus(
      order.placedAt,
      now,
      order.etaMin,
      order.prepTimeMin,
      null,
      simSpeed,
    );

    if (status !== 'PLACED' && status !== 'ACCEPTED') {
      throw new AppError(
        'CANNOT_CANCEL',
        `Order cannot be cancelled once it is ${status}.`,
        'Cancellation is only allowed during PLACED and ACCEPTED.',
        409,
      );
    }

    await tx
      .update(orders)
      .set({
        status: 'CANCELLED',
        cancelledAt: now,
        updatedAt: now,
      })
      .where(eq(orders.id, order.id));
    finalStatus = 'CANCELLED';
  });

  return { order_id: orderId, status: finalStatus };
}

export interface UsualDishOutput extends SafeDishOutput {
  restaurant_id: string;
  restaurant_name: string;
  order_count: number;
}

/**
 * Returns the user's most frequently ordered dishes from past non-cancelled orders,
 * re-checking every dish against current profile diet/allergens and opening hours.
 */
export async function getUsualDishes(
  uid: string,
  limit = 4,
  clock: () => Date = () => new Date(),
): Promise<{ items: UsualDishOutput[]; hidden_count: number }> {
  const profile = await getProfile(uid);
  if (!profile) return { items: [], hidden_count: 0 };

  const db = getDb();
  const pastOrders = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.userId, uid), isNull(orders.cancelledAt)))
    .orderBy(desc(orders.placedAt))
    .limit(20);

  if (pastOrders.length === 0) return { items: [], hidden_count: 0 };

  const pastItems = await db
    .select({ dishId: orderItems.dishId, quantity: orderItems.quantity })
    .from(orderItems)
    .where(
      inArray(
        orderItems.orderId,
        pastOrders.map((o) => o.id),
      ),
    );

  const counts = new Map<string, number>();
  for (const row of pastItems) {
    counts.set(row.dishId, (counts.get(row.dishId) ?? 0) + row.quantity);
  }

  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const cat = await loadCatalogue();
  const now = clock();
  const safe: UsualDishOutput[] = [];
  let hiddenCount = 0;

  for (const [dishId, count] of ranked) {
    const dish = cat.dishesById.get(dishId);
    const restaurant = dish ? cat.restaurantsById.get(dish.restaurantId) : undefined;
    if (!dish || !restaurant) continue;

    if (!isRestaurantOpen(restaurant, now)) {
      hiddenCount++;
      continue;
    }

    const safety = checkDish(dish, {
      diet: profile.diet,
      allergens: profile.allergens,
    });
    if (!safety.ok) {
      hiddenCount++;
      continue;
    }

    safe.push({
      id: dish.id,
      name: sanitizeName(dish.name),
      price: dish.price,
      diet_class: dish.dietClass,
      jain_friendly: dish.jainFriendly,
      spice_level: dish.spiceLevel,
      prep_time_min: dish.prepTimeMin,
      rating: dish.rating,
      eta_min: computeEtaMin(
        dish.prepTimeMin,
        profile.lat,
        profile.lng,
        restaurant.lat,
        restaurant.lng,
      ),
      restaurant_id: restaurant.id,
      restaurant_name: sanitizeName(restaurant.name),
      order_count: count,
    });

    if (safe.length >= Math.min(Math.max(limit, 1), 10)) break;
  }

  return { items: safe, hidden_count: hiddenCount };
}
