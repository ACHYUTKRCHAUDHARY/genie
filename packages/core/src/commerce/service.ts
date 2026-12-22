import { createHash, randomBytes } from 'node:crypto';
import { Timestamp } from 'firebase-admin/firestore';
import { getProfile } from '../auth/users';
import { loadCatalogue } from '../catalogue';
import { AppError } from '../errors';
import { COLLECTIONS, getDb } from '../firebase';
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
  const deliveryFee = items.length > 0 && Number.isFinite(DELIVERY_FEE_INR) ? Math.round(DELIVERY_FEE_INR) : 0;
  const taxes =
    items.length > 0 && Number.isFinite(TAX_RATE) ? Math.round(subtotal * TAX_RATE) : 0;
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

      const etaMin = computeEtaMin(d.prepTimeMin, profile.lat, profile.lng, r.lat, r.lng);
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
      (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.eta_min - b.eta_min || a.id.localeCompare(b.id),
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

  matched.sort((a, b) => b.rating - a.rating || a.eta_min - b.eta_min || a.id.localeCompare(b.id));
  const restaurants = matched.slice(0, limit);

  let filterHint: string | undefined;
  if (restaurants.length === 0) {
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
    restaurants,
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
  const dishes: SafeDishOutput[] = [];
  const hiddenReasons: Record<string, number> = {};
  let hiddenCount = 0;

  for (const d of cat.dishesByRestaurantId.get(restaurant.id) ?? []) {
    const check = checkDish(d, constraints);
    if (!check.ok) {
      hiddenCount++;
      hiddenReasons[check.code] = (hiddenReasons[check.code] ?? 0) + 1;
      continue;
    }
    dishes.push({
      id: d.id,
      name: sanitizeName(d.name),
      price: d.price,
      diet_class: d.dietClass,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      prep_time_min: d.prepTimeMin,
      rating: d.rating,
      eta_min: computeEtaMin(d.prepTimeMin, profile.lat, profile.lng, restaurant.lat, restaurant.lng),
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
    dishes,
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
    warnings.push(`Cart total ₹${totals.total} exceeds your profile budget of ₹${profile.defaultBudget}.`);
  }
  if (totals.total > HIGH_VALUE_LIMIT_INR) {
    warnings.push(`Orders above ₹${HIGH_VALUE_LIMIT_INR} require an extra confirmation.`);
  }

  const etaMin =
    restaurant && profile && maxPrepMin > 0
      ? computeEtaMin(maxPrepMin, profile.lat, profile.lng, restaurant.lat, restaurant.lng)
      : null;

  return {
    restaurant_id: items.length > 0 && restaurant ? restaurant.id : null,
    restaurant_name: items.length > 0 && restaurant ? sanitizeName(restaurant.name) : null,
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
  const [profile, cat, snap] = await Promise.all([
    getProfile(uid),
    loadCatalogue(),
    getDb().collection(COLLECTIONS.carts).doc(uid).get(),
  ]);

  if (!snap.exists) {
    return buildCartView(null, 1, {}, cat.dishesById, profile);
  }
  const d = snap.data() ?? {};
  const restId = typeof d.restaurantId === 'string' ? d.restaurantId : null;
  const restaurant = restId ? cat.restaurantsById.get(restId) ?? null : null;
  const items = (d.items && typeof d.items === 'object' ? d.items : {}) as Record<string, number>;
  return buildCartView(restaurant, Number(d.version ?? 1), items, cat.dishesById, profile);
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
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 20) {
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

  // Only check open/guardrails when adding or setting positive quantity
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
  const cartRef = db.collection(COLLECTIONS.carts).doc(uid);
  const now = clock();
  const ts = Timestamp.fromDate(now);

  let updatedItems: Record<string, number> = {};
  let updatedRestaurantId: string | null = null;
  let updatedVersion = 1;

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(cartRef);
    const currentData = snap.exists ? snap.data() ?? {} : {};
    const currentRestId =
      typeof currentData.restaurantId === 'string' ? currentData.restaurantId : null;
    const currentItems: Record<string, number> = {
      ...((currentData.items && typeof currentData.items === 'object'
        ? currentData.items
        : {}) as Record<string, number>),
    };
    const currentVersion = Number(currentData.version ?? 1);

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
      // Clear cart when replace_cart is explicitly requested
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

    updatedRestaurantId = Object.keys(updatedItems).length > 0 ? restaurant.id : null;
    updatedVersion = currentVersion + 1;

    tx.set(cartRef, {
      uid,
      restaurantId: updatedRestaurantId,
      items: updatedItems,
      version: updatedVersion,
      createdAt: snap.exists ? (currentData.createdAt ?? ts) : ts,
      updatedAt: ts,
    });
  });

  return buildCartView(
    updatedRestaurantId ? restaurant : null,
    updatedVersion,
    updatedItems,
    cat.dishesById,
    profile,
  );
}

export async function clearCart(uid: string, clock: () => Date = () => new Date()): Promise<CartView> {
  const db = getDb();
  const cartRef = db.collection(COLLECTIONS.carts).doc(uid);
  const ts = Timestamp.fromDate(clock());
  let nextVersion = 2;

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(cartRef);
    const currentVersion = Number(snap.data()?.version ?? 1);
    nextVersion = currentVersion + 1;
    tx.set(cartRef, {
      uid,
      restaurantId: null,
      items: {},
      version: nextVersion,
      createdAt: snap.exists ? (snap.data()?.createdAt ?? ts) : ts,
      updatedAt: ts,
    });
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

async function recentOrderedTotal(uid: string, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - SPLIT_ORDER_WINDOW_MS);
  const snap = await getDb()
    .collection(COLLECTIONS.orders)
    .where('uid', '==', uid)
    .get();

  let sum = 0;
  for (const doc of snap.docs) {
    const d = doc.data();
    if (d.cancelledAt) continue;
    const placedAt =
      d.placedAt instanceof Timestamp ? d.placedAt.toDate() : new Date(0);
    if (placedAt.getTime() >= cutoff.getTime()) {
      sum += Number(d.total ?? 0);
    }
  }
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
  const cartSnap = await db.collection(COLLECTIONS.carts).doc(uid).get();
  const cartData = cartSnap.exists ? cartSnap.data() ?? {} : {};
  const restId = typeof cartData.restaurantId === 'string' ? cartData.restaurantId : null;
  const itemsMap = (cartData.items && typeof cartData.items === 'object'
    ? cartData.items
    : {}) as Record<string, number>;
  const cartVersion = Number(cartData.version ?? 1);

  if (!restId || Object.keys(itemsMap).length === 0) {
    throw new AppError(
      'EMPTY_CART',
      'Your cart is empty.',
      'Add at least one safe dish before previewing the order.',
      409,
    );
  }

  const restaurant = cat.restaurantsById.get(restId);
  if (!restaurant) {
    throw new AppError('NOT_FOUND', 'Restaurant not found.', 'Clear your cart and try again.', 404);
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

  for (const [dishId, quantity] of Object.entries(itemsMap)) {
    const dish = cat.dishesById.get(dishId);
    if (!dish) {
      throw new AppError('NOT_FOUND', `Dish ${dishId} is no longer available.`, 'Update your cart.', 404);
    }
    const check = checkDish(dish, constraints);
    if (!check.ok) {
      throw new AppError(check.code, check.reason, 'Remove the unsafe item from your cart.', 409);
    }
    if (dish.prepTimeMin > maxPrepMin) maxPrepMin = dish.prepTimeMin;
    items.push({
      dishId: dish.id,
      name: sanitizeName(dish.name),
      unitPrice: dish.price,
      quantity,
    });
  }

  const totals = computeTotals(items);
  const etaMin = computeEtaMin(maxPrepMin, profile.lat, profile.lng, restaurant.lat, restaurant.lng);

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
  const needsHighValueAck = totals.total > HIGH_VALUE_LIMIT_INR || recentTotal + totals.total > HIGH_VALUE_LIMIT_INR;
  const warnings: string[] = [];
  if (totals.total > profile.defaultBudget) {
    warnings.push(`Total ₹${totals.total} exceeds your profile budget of ₹${profile.defaultBudget}.`);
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

  await db.collection(COLLECTIONS.previews).doc(idHash).set({
    idHash,
    uid,
    restaurantId: restaurant.id,
    cartVersion,
    snapshotHash,
    total: totals.total,
    etaMin,
    prepTimeMin: maxPrepMin,
    items,
    address: profile.address,
    needsHighValueAck,
    expiresAt: Timestamp.fromDate(expiresAt),
    usedAt: null,
    orderId: null,
    createdAt: Timestamp.fromDate(now),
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
  const previewRef = db.collection(COLLECTIONS.previews).doc(idHash);
  const cartRef = db.collection(COLLECTIONS.carts).doc(uid);
  const profile = requireCompleteProfile(await getProfile(uid));
  const cat = await loadCatalogue();
  const recentTotal = await recentOrderedTotal(uid, now);

  let result: PlaceOrderOutput | null = null;

  await db.runTransaction(async (tx) => {
    const [previewSnap, cartSnap] = await Promise.all([
      tx.get(previewRef),
      tx.get(cartRef),
    ]);

    if (!previewSnap.exists) {
      throw new AppError(
        'CONFIRMATION_INVALID',
        'Confirmation id not found.',
        'Call preview_order first to get a valid confirmation_id.',
        409,
      );
    }

    const p = previewSnap.data() ?? {};
    if (p.uid !== uid) {
      throw new AppError(
        'CONFIRMATION_INVALID',
        'Confirmation id does not belong to you.',
        'Call preview_order first to get your own confirmation_id.',
        409,
      );
    }

    // Idempotent replay: a used confirmation returns the order it already created.
    if (p.usedAt !== null && p.usedAt !== undefined && typeof p.orderId === 'string') {
      const existingOrderSnap = await tx.get(db.collection(COLLECTIONS.orders).doc(p.orderId));
      const od = existingOrderSnap.data();
      result = {
        order_id: p.orderId,
        status: (od?.status ?? 'PLACED') as OrderStatus,
        total: Number(od?.total ?? p.total),
        eta_min: Number(od?.etaMin ?? p.etaMin),
      };
      return;
    }

    const expiresAt =
      p.expiresAt instanceof Timestamp ? p.expiresAt.toDate() : new Date(0);
    if (expiresAt.getTime() <= now.getTime()) {
      throw new AppError(
        'CONFIRMATION_EXPIRED',
        'This order preview has expired.',
        'Call preview_order again and confirm the new summary.',
        409,
      );
    }

    const cartData = cartSnap.exists ? cartSnap.data() ?? {} : {};
    const currentVersion = Number(cartData.version ?? 1);
    if (currentVersion !== Number(p.cartVersion)) {
      throw new AppError(
        'CART_CHANGED',
        'Your cart or profile changed after the preview.',
        'Call preview_order again to review the updated order.',
        409,
      );
    }

    const restaurant = cat.restaurantsById.get(String(p.restaurantId));
    if (!restaurant || !isRestaurantOpen(restaurant, now)) {
      throw new AppError(
        'RESTAURANT_CLOSED',
        'The restaurant is closed now and cannot accept orders.',
        'Choose an open restaurant instead.',
        409,
      );
    }

    const itemsMap = (cartData.items && typeof cartData.items === 'object'
      ? cartData.items
      : {}) as Record<string, number>;
    const currentItems: OrderItemSnapshot[] = [];
    for (const [dishId, quantity] of Object.entries(itemsMap)) {
      const dish = cat.dishesById.get(dishId);
      if (!dish) {
        throw new AppError('CART_CHANGED', 'A dish in your cart is no longer available.', 'Review your cart.', 409);
      }
      const safety = checkDish(dish, { diet: profile.diet, allergens: profile.allergens });
      if (!safety.ok) {
        throw new AppError(safety.code, safety.reason, 'Remove the unsafe item and preview again.', 409);
      }
      currentItems.push({
        dishId: dish.id,
        name: sanitizeName(dish.name),
        unitPrice: dish.price,
        quantity,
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

    const requiresHighValue =
      totals.total > HIGH_VALUE_LIMIT_INR || recentTotal + totals.total > HIGH_VALUE_LIMIT_INR;
    if (requiresHighValue && input.acknowledgeHighValue !== true) {
      throw new AppError(
        'HIGH_VALUE_ACK_REQUIRED',
        `Orders above ₹${HIGH_VALUE_LIMIT_INR} (including recent orders in the last 10 minutes) need an extra acknowledgement.`,
        'Confirm the total again and pass acknowledge_high_value: true.',
        409,
      );
    }

    const orderRef = db.collection(COLLECTIONS.orders).doc();
    const ts = Timestamp.fromDate(now);

    tx.update(previewRef, {
      usedAt: ts,
      orderId: orderRef.id,
    });

    tx.set(orderRef, {
      uid,
      restaurantId: restaurant.id,
      items: currentItems,
      total: totals.total,
      address: profile.address,
      status: 'PLACED',
      placedAt: ts,
      etaMin: Number(p.etaMin),
      prepTimeMin: Number(p.prepTimeMin ?? 15),
      cancelledAt: null,
      previewIdHash: idHash,
      createdAt: ts,
      updatedAt: ts,
    });

    tx.set(cartRef, {
      uid,
      restaurantId: null,
      items: {},
      version: currentVersion + 1,
      createdAt: cartSnap.exists ? (cartData.createdAt ?? ts) : ts,
      updatedAt: ts,
    });

    result = {
      order_id: orderRef.id,
      status: 'PLACED',
      total: totals.total,
      eta_min: Number(p.etaMin),
    };
  });

  if (!result) {
    throw new AppError('INTERNAL_ERROR', 'Order could not be placed.', 'Please try again.', 500);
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
  const snap = await getDb().collection(COLLECTIONS.orders).doc(orderId).get();
  if (!snap.exists || snap.data()?.uid !== uid) {
    throw new AppError('NOT_FOUND', 'Order not found.', 'Check the order_id and try again.', 404);
  }

  const d = snap.data() ?? {};
  const placedAt = d.placedAt instanceof Timestamp ? d.placedAt.toDate() : new Date(0);
  const cancelledAt = d.cancelledAt instanceof Timestamp ? d.cancelledAt.toDate() : null;
  const etaMin = Number(d.etaMin ?? 20);
  const prepTimeMin = Number(d.prepTimeMin ?? 15);
  const simSpeed = getSimSpeed();
  const now = clock();

  const status = computeOrderStatus(placedAt, now, etaMin, prepTimeMin, cancelledAt, simSpeed);
  const elapsedSimMin = Math.max(0, ((now.getTime() - placedAt.getTime()) / 60_000) * simSpeed);
  const remainingEta = status === 'DELIVERED' || status === 'CANCELLED' ? 0 : Math.max(0, Math.ceil(etaMin - elapsedSimMin));

  return {
    order_id: snap.id,
    status,
    placed_at: placedAt.toISOString(),
    eta_min: remainingEta,
    timeline: buildOrderTimeline(placedAt, etaMin, prepTimeMin, simSpeed),
    can_cancel: status === 'PLACED' || status === 'ACCEPTED',
  };
}

export async function cancelOrder(
  uid: string,
  orderId: string,
  clock: () => Date = () => new Date(),
): Promise<{ order_id: string; status: OrderStatus }> {
  const db = getDb();
  const ref = db.collection(COLLECTIONS.orders).doc(orderId);
  const now = clock();
  const simSpeed = getSimSpeed();

  let finalStatus: OrderStatus = 'CANCELLED';

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.uid !== uid) {
      throw new AppError('NOT_FOUND', 'Order not found.', 'Check the order_id and try again.', 404);
    }

    const d = snap.data() ?? {};
    const placedAt = d.placedAt instanceof Timestamp ? d.placedAt.toDate() : new Date(0);
    const cancelledAt = d.cancelledAt instanceof Timestamp ? d.cancelledAt.toDate() : null;
    if (cancelledAt) {
      // Idempotent cancel
      finalStatus = 'CANCELLED';
      return;
    }

    const etaMin = Number(d.etaMin ?? 20);
    const prepTimeMin = Number(d.prepTimeMin ?? 15);
    const status = computeOrderStatus(placedAt, now, etaMin, prepTimeMin, null, simSpeed);

    if (status !== 'PLACED' && status !== 'ACCEPTED') {
      throw new AppError(
        'CANNOT_CANCEL',
        `Order cannot be cancelled once it is ${status}.`,
        'Cancellation is only allowed during PLACED and ACCEPTED.',
        409,
      );
    }

    const ts = Timestamp.fromDate(now);
    tx.update(ref, {
      status: 'CANCELLED',
      cancelledAt: ts,
      updatedAt: ts,
    });
    finalStatus = 'CANCELLED';
  });

  return { order_id: orderId, status: finalStatus };
}
