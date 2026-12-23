import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { getProfile } from '../auth/users';
import { loadCatalogue } from '../catalogue';
import { getDb, groupCartItems, groupCarts, orderItems, orders, profiles } from '../db';
import { AppError } from '../errors';
import { checkDish, sanitizeName } from '../guardrails';
import type { CanonicalAllergen, Diet, OrderItemSnapshot, ProfileDoc } from '../types';
import { DELIVERY_FEE_INR, HIGH_VALUE_LIMIT_INR, TAX_RATE } from './service';
import { computeEtaMin, isRestaurantOpen } from './time';

export const GROUP_CART_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const DIET_ORDER: Record<Diet, number> = {
  jain: 0,
  veg: 1,
  eggetarian: 2,
  nonveg: 3,
};

/**
 * Combines profiles into the strictest diet and the union of all allergens.
 * Used when strictSafety is enabled on a group cart so no participant is exposed.
 */
export function computeGroupConstraints(
  participantProfiles: Array<{ diet: Diet; allergens: CanonicalAllergen[] }>,
): { diet: Diet; allergens: CanonicalAllergen[] } {
  if (participantProfiles.length === 0) {
    return { diet: 'nonveg', allergens: [] };
  }
  let strictestDiet: Diet = 'nonveg';
  const allergenSet = new Set<CanonicalAllergen>();

  for (const p of participantProfiles) {
    if (DIET_ORDER[p.diet] < DIET_ORDER[strictestDiet]) {
      strictestDiet = p.diet;
    }
    for (const a of p.allergens) allergenSet.add(a);
  }

  return {
    diet: strictestDiet,
    allergens: [...allergenSet].sort(),
  };
}

function requireCompleteProfile(profile: ProfileDoc | null): ProfileDoc {
  if (!profile) {
    throw new AppError(
      'INVALID_INPUT',
      'Profile is incomplete.',
      'Save your diet, city, and delivery address on the profile page before joining a group order.',
      400,
    );
  }
  return profile;
}

function computeTotals(subtotal: number, hasItems: boolean) {
  const deliveryFee =
    hasItems && Number.isFinite(DELIVERY_FEE_INR) ? Math.round(DELIVERY_FEE_INR) : 0;
  const taxes =
    hasItems && Number.isFinite(TAX_RATE) ? Math.round(subtotal * TAX_RATE) : 0;
  return { subtotal, deliveryFee, taxes, total: subtotal + deliveryFee + taxes };
}

export interface GroupCartView {
  id: string;
  invite_code: string;
  host_user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  strict_safety: boolean;
  status: 'OPEN' | 'LOCKED' | 'PLACED';
  version: number;
  order_id: string | null;
  expires_at: string;
  safety: {
    diet: Diet;
    allergens: CanonicalAllergen[];
    participant_count: number;
  };
  items: Array<{
    user_id: string;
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
  needs_high_value_ack: boolean;
}

export async function createGroupCart(
  hostUid: string,
  options: { strictSafety?: boolean; now?: Date } = {},
): Promise<GroupCartView> {
  const hostProfile = requireCompleteProfile(await getProfile(hostUid));
  const now = options.now ?? new Date();
  const id = `grp_${randomUUID()}`;
  const inviteCode = `g_${randomBytes(9).toString('base64url')}`;
  const expiresAt = new Date(now.getTime() + GROUP_CART_TTL_MS);
  const strictSafety = options.strictSafety ?? true;

  await getDb().insert(groupCarts).values({
    id,
    inviteCode,
    hostUserId: hostUid,
    restaurantId: null,
    strictSafety,
    status: 'OPEN',
    version: 1,
    orderId: null,
    expiresAt,
    createdAt: now,
    updatedAt: now,
  });

  return {
    id,
    invite_code: inviteCode,
    host_user_id: hostUid,
    restaurant_id: null,
    restaurant_name: null,
    strict_safety: strictSafety,
    status: 'OPEN',
    version: 1,
    order_id: null,
    expires_at: expiresAt.toISOString(),
    safety: {
      diet: hostProfile.diet,
      allergens: hostProfile.allergens,
      participant_count: 1,
    },
    items: [],
    subtotal: 0,
    delivery_fee: 0,
    taxes: 0,
    total: 0,
    needs_high_value_ack: false,
  };
}

export async function getGroupCart(inviteCode: string): Promise<GroupCartView> {
  const db = getDb();
  const [cart] = await db
    .select()
    .from(groupCarts)
    .where(eq(groupCarts.inviteCode, inviteCode))
    .limit(1);

  if (!cart) {
    throw new AppError(
      'NOT_FOUND',
      'Group order link not found.',
      'Check the shared link and try again.',
      404,
    );
  }

  const [itemRows, cat] = await Promise.all([
    db.select().from(groupCartItems).where(eq(groupCartItems.groupCartId, cart.id)),
    loadCatalogue(),
  ]);

  const userIds = [...new Set([cart.hostUserId, ...itemRows.map((i) => i.userId)])];
  const profileRows = await db
    .select({
      userId: profiles.userId,
      diet: profiles.diet,
      allergens: profiles.allergens,
    })
    .from(profiles)
    .where(inArray(profiles.userId, userIds));

  const combined = computeGroupConstraints(
    profileRows.map((p) => ({
      diet: p.diet as Diet,
      allergens: p.allergens as CanonicalAllergen[],
    })),
  );

  const items: GroupCartView['items'] = [];
  let subtotal = 0;
  for (const row of itemRows) {
    const dish = cat.dishesById.get(row.dishId);
    if (!dish) continue;
    const lineTotal = dish.price * row.quantity;
    subtotal += lineTotal;
    items.push({
      user_id: row.userId,
      dish_id: dish.id,
      name: sanitizeName(dish.name),
      unit_price: dish.price,
      quantity: row.quantity,
      line_total: lineTotal,
    });
  }

  const totals = computeTotals(subtotal, items.length > 0);
  const restaurant = cart.restaurantId
    ? (cat.restaurantsById.get(cart.restaurantId) ?? null)
    : null;

  return {
    id: cart.id,
    invite_code: cart.inviteCode,
    host_user_id: cart.hostUserId,
    restaurant_id: items.length > 0 && restaurant ? restaurant.id : null,
    restaurant_name:
      items.length > 0 && restaurant ? sanitizeName(restaurant.name) : null,
    strict_safety: cart.strictSafety,
    status: cart.status as GroupCartView['status'],
    version: cart.version,
    order_id: cart.orderId,
    expires_at: cart.expiresAt.toISOString(),
    safety: {
      diet: combined.diet,
      allergens: combined.allergens,
      participant_count: userIds.length,
    },
    items,
    subtotal: totals.subtotal,
    delivery_fee: totals.deliveryFee,
    taxes: totals.taxes,
    total: totals.total,
    needs_high_value_ack: totals.total > HIGH_VALUE_LIMIT_INR,
  };
}

export async function addGroupCartItem(
  uid: string,
  inviteCode: string,
  input: { dishId: string; quantity: number; mode?: 'add' | 'set' },
  clock: () => Date = () => new Date(),
): Promise<GroupCartView> {
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 20) {
    throw new AppError(
      'INVALID_INPUT',
      'Quantity must be an integer between 0 and 20.',
      'Pass a quantity from 0 to 20.',
      400,
    );
  }

  const participantProfile = requireCompleteProfile(await getProfile(uid));
  const db = getDb();
  const now = clock();

  const [cart] = await db
    .select()
    .from(groupCarts)
    .where(eq(groupCarts.inviteCode, inviteCode))
    .limit(1);

  if (!cart) {
    throw new AppError('NOT_FOUND', 'Group order link not found.', 'Check the link.', 404);
  }
  if (cart.status !== 'OPEN') {
    throw new AppError(
      'CART_CHANGED',
      `This group order is already ${cart.status}.`,
      'Ask the host to start a new group link.',
      409,
    );
  }
  if (cart.expiresAt.getTime() <= now.getTime()) {
    throw new AppError(
      'CONFIRMATION_EXPIRED',
      'This group order link has expired.',
      'Ask the host to create a new link.',
      409,
    );
  }

  const cat = await loadCatalogue();
  const dish = cat.dishesById.get(input.dishId);
  if (!dish) {
    throw new AppError('NOT_FOUND', 'Dish not found.', 'Choose a valid dish_id.', 404);
  }
  const restaurant = cat.restaurantsById.get(dish.restaurantId);
  if (!restaurant) {
    throw new AppError('NOT_FOUND', 'Restaurant not found.', 'Try another dish.', 404);
  }

  if (input.quantity > 0) {
    if (!isRestaurantOpen(restaurant, now)) {
      throw new AppError(
        'RESTAURANT_CLOSED',
        `${sanitizeName(restaurant.name)} is currently closed.`,
        'Choose an open restaurant instead.',
        409,
      );
    }

    // Check participant's own profile first.
    const ownSafety = checkDish(dish, {
      diet: participantProfile.diet,
      allergens: participantProfile.allergens,
    });
    if (!ownSafety.ok) {
      throw new AppError(ownSafety.code, ownSafety.reason, 'Pick a safe dish for your profile.', 409);
    }

    // When strictSafety is on, also check against the union of ALL group members' constraints.
    if (cart.strictSafety) {
      const existingRows = await db
        .select({ userId: groupCartItems.userId })
        .from(groupCartItems)
        .where(eq(groupCartItems.groupCartId, cart.id));
      const allUserIds = [...new Set([cart.hostUserId, uid, ...existingRows.map((r) => r.userId)])];
      const memberProfiles = await db
        .select({ diet: profiles.diet, allergens: profiles.allergens })
        .from(profiles)
        .where(inArray(profiles.userId, allUserIds));

      const groupConstraints = computeGroupConstraints(
        memberProfiles.map((p) => ({
          diet: p.diet as Diet,
          allergens: p.allergens as CanonicalAllergen[],
        })),
      );
      const groupSafety = checkDish(dish, groupConstraints);
      if (!groupSafety.ok) {
        throw new AppError(
          groupSafety.code,
          `Group strict safety blocked this dish: ${groupSafety.reason}`,
          'Choose a dish that is safe for everyone in the group.',
          409,
        );
      }
    }
  }

  await db.transaction(async (tx) => {
    const existingAll = await tx
      .select()
      .from(groupCartItems)
      .where(eq(groupCartItems.groupCartId, cart.id));

    if (
      input.quantity > 0 &&
      cart.restaurantId &&
      cart.restaurantId !== restaurant.id &&
      existingAll.length > 0
    ) {
      throw new AppError(
        'DIFFERENT_RESTAURANT',
        `This group order is already from ${sanitizeName(cat.restaurantsById.get(cart.restaurantId)?.name ?? cart.restaurantId)}.`,
        'Everyone in a group order must pick dishes from the same restaurant.',
        409,
      );
    }

    const mine = existingAll.find((r) => r.userId === uid && r.dishId === dish.id);
    const mode = input.mode ?? 'add';
    const nextQty = mode === 'set' ? input.quantity : (mine?.quantity ?? 0) + input.quantity;
    if (nextQty > 20) {
      throw new AppError('INVALID_INPUT', 'Maximum quantity per dish is 20.', 'Reduce the quantity.', 400);
    }

    if (nextQty <= 0) {
      if (mine) {
        await tx
          .delete(groupCartItems)
          .where(
            and(
              eq(groupCartItems.groupCartId, cart.id),
              eq(groupCartItems.userId, uid),
              eq(groupCartItems.dishId, dish.id),
            ),
          );
      }
    } else if (mine) {
      await tx
        .update(groupCartItems)
        .set({ quantity: nextQty })
        .where(
          and(
            eq(groupCartItems.groupCartId, cart.id),
            eq(groupCartItems.userId, uid),
            eq(groupCartItems.dishId, dish.id),
          ),
        );
    } else {
      await tx.insert(groupCartItems).values({
        groupCartId: cart.id,
        userId: uid,
        dishId: dish.id,
        quantity: nextQty,
      });
    }

    const remaining = await tx
      .select({ dishId: groupCartItems.dishId })
      .from(groupCartItems)
      .where(eq(groupCartItems.groupCartId, cart.id));

    await tx
      .update(groupCarts)
      .set({
        restaurantId: remaining.length > 0 ? restaurant.id : null,
        version: cart.version + 1,
        updatedAt: now,
      })
      .where(eq(groupCarts.id, cart.id));
  });

  return getGroupCart(inviteCode);
}

export async function placeGroupOrder(
  hostUid: string,
  inviteCode: string,
  options: { acknowledgeHighValue?: boolean } = {},
  clock: () => Date = () => new Date(),
): Promise<{ order_id: string; status: 'PLACED'; total: number; eta_min: number }> {
  const hostProfile = requireCompleteProfile(await getProfile(hostUid));
  const db = getDb();
  const now = clock();
  const cat = await loadCatalogue();

  const [cart] = await db
    .select()
    .from(groupCarts)
    .where(eq(groupCarts.inviteCode, inviteCode))
    .limit(1);

  if (!cart) {
    throw new AppError('NOT_FOUND', 'Group order link not found.', 'Check the link.', 404);
  }
  if (cart.hostUserId !== hostUid) {
    throw new AppError(
      'UNAUTHORIZED',
      'Only the group order host can place this order.',
      'Ask the host to confirm and place the order.',
      403,
    );
  }
  if (cart.status === 'PLACED' && cart.orderId) {
    const [existing] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, cart.orderId))
      .limit(1);
    return {
      order_id: cart.orderId,
      status: 'PLACED',
      total: existing?.total ?? 0,
      eta_min: existing?.etaMin ?? 25,
    };
  }
  if (cart.status !== 'OPEN') {
    throw new AppError('CART_CHANGED', `Group order is ${cart.status}.`, 'Start a new link.', 409);
  }

  const rows = await db
    .select()
    .from(groupCartItems)
    .where(eq(groupCartItems.groupCartId, cart.id));

  if (!cart.restaurantId || rows.length === 0) {
    throw new AppError('EMPTY_CART', 'Group cart is empty.', 'Add at least one dish first.', 409);
  }

  const restaurant = cat.restaurantsById.get(cart.restaurantId);
  if (!restaurant || !isRestaurantOpen(restaurant, now)) {
    throw new AppError(
      'RESTAURANT_CLOSED',
      'Restaurant is closed now and cannot accept orders.',
      'Choose an open restaurant instead.',
      409,
    );
  }

  const allUserIds = [...new Set([cart.hostUserId, ...rows.map((r) => r.userId)])];
  const memberProfiles = await db
    .select({ diet: profiles.diet, allergens: profiles.allergens })
    .from(profiles)
    .where(inArray(profiles.userId, allUserIds));

  const groupConstraints = computeGroupConstraints(
    memberProfiles.map((p) => ({
      diet: p.diet as Diet,
      allergens: p.allergens as CanonicalAllergen[],
    })),
  );

  // Merge duplicate dishIds across participants for the final order_items rows.
  const mergedMap = new Map<string, OrderItemSnapshot>();
  let maxPrepMin = 0;

  for (const row of rows) {
    const dish = cat.dishesById.get(row.dishId);
    if (!dish) {
      throw new AppError('CART_CHANGED', 'A dish in the group cart is unavailable.', 'Review cart.', 409);
    }
    if (cart.strictSafety) {
      const check = checkDish(dish, groupConstraints);
      if (!check.ok) {
        throw new AppError(check.code, check.reason, 'Remove the unsafe dish first.', 409);
      }
    }
    if (dish.prepTimeMin > maxPrepMin) maxPrepMin = dish.prepTimeMin;
    const prev = mergedMap.get(dish.id);
    if (prev) {
      prev.quantity += row.quantity;
    } else {
      mergedMap.set(dish.id, {
        dishId: dish.id,
        name: sanitizeName(dish.name),
        unitPrice: dish.price,
        quantity: row.quantity,
      });
    }
  }

  const items = [...mergedMap.values()];
  const subtotal = items.reduce((s, i) => s + i.unitPrice * i.quantity, 0);
  const totals = computeTotals(subtotal, items.length > 0);
  if (totals.total > HIGH_VALUE_LIMIT_INR && options.acknowledgeHighValue !== true) {
    throw new AppError(
      'HIGH_VALUE_ACK_REQUIRED',
      `Group order total ₹${totals.total} exceeds ₹${HIGH_VALUE_LIMIT_INR} and needs extra confirmation.`,
      'Confirm again with acknowledge_high_value: true.',
      409,
    );
  }

  const etaMin = computeEtaMin(
    maxPrepMin,
    hostProfile.lat,
    hostProfile.lng,
    restaurant.lat,
    restaurant.lng,
  );
  const orderId = `ord_${randomUUID()}`;
  const previewIdHash = createHash('sha256')
    .update(`group:${cart.id}:${cart.version}`, 'utf8')
    .digest('hex');

  await db.transaction(async (tx) => {
    await tx.insert(orders).values({
      id: orderId,
      userId: hostUid,
      restaurantId: restaurant.id,
      total: totals.total,
      address: hostProfile.address,
      status: 'PLACED',
      placedAt: now,
      etaMin,
      prepTimeMin: maxPrepMin,
      cancelledAt: null,
      previewIdHash,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(orderItems).values(
      items.map((i) => ({
        orderId,
        dishId: i.dishId,
        name: i.name,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
      })),
    );
    await tx
      .update(groupCarts)
      .set({
        status: 'PLACED',
        orderId,
        version: cart.version + 1,
        updatedAt: now,
      })
      .where(eq(groupCarts.id, cart.id));
  });

  return { order_id: orderId, status: 'PLACED', total: totals.total, eta_min: etaMin };
}
