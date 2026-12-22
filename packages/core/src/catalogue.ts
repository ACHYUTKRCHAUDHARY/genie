import { Timestamp } from 'firebase-admin/firestore';
import { COLLECTIONS, getDb } from './firebase';
import type { DishDoc, RestaurantDoc } from './types';

export interface CatalogueSnapshot {
  restaurants: RestaurantDoc[];
  dishes: DishDoc[];
  restaurantsById: Map<string, RestaurantDoc>;
  dishesById: Map<string, DishDoc>;
  dishesByRestaurantId: Map<string, DishDoc[]>;
  loadedAtMs: number;
}

const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let cached: CatalogueSnapshot | null = null;

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date(0);
}

/**
 * Loads the catalogue (restaurants and dishes only — never user data) into
 * server memory so searches avoid repeated Firestore scans and composite indexes.
 */
export async function loadCatalogue(
  options: { force?: boolean; ttlMs?: number; nowMs?: number } = {},
): Promise<CatalogueSnapshot> {
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;

  if (!options.force && cached && nowMs - cached.loadedAtMs < ttlMs) {
    return cached;
  }

  const db = getDb();
  const [restSnap, dishSnap] = await Promise.all([
    db.collection(COLLECTIONS.restaurants).get(),
    db.collection(COLLECTIONS.dishes).get(),
  ]);

  const restaurants: RestaurantDoc[] = restSnap.docs.map((doc) => {
    const d = doc.data();
    return {
      id: doc.id,
      name: String(d.name ?? ''),
      city: d.city,
      cuisines: Array.isArray(d.cuisines) ? d.cuisines : [],
      description: String(d.description ?? ''),
      lat: Number(d.lat),
      lng: Number(d.lng),
      rating: Number(d.rating),
      opensAt: typeof d.opensAt === 'string' ? d.opensAt : null,
      closesAt: typeof d.closesAt === 'string' ? d.closesAt : null,
      isOpenOverride:
        typeof d.isOpenOverride === 'boolean' ? d.isOpenOverride : null,
      ...(typeof d.priceBand === 'number' ? { priceBand: d.priceBand } : {}),
      createdAt: toDate(d.createdAt),
      updatedAt: toDate(d.updatedAt),
    };
  });

  const dishes: DishDoc[] = dishSnap.docs.map((doc) => {
    const d = doc.data();
    return {
      id: doc.id,
      restaurantId: String(d.restaurantId ?? ''),
      name: String(d.name ?? ''),
      price: Number(d.price),
      dietClass: d.dietClass,
      jainFriendly: Boolean(d.jainFriendly),
      spiceLevel: Number(d.spiceLevel ?? 0),
      allergens: Array.isArray(d.allergens) ? d.allergens : null,
      prepTimeMin: Number(d.prepTimeMin),
      rating: typeof d.rating === 'number' ? d.rating : null,
      createdAt: toDate(d.createdAt),
      updatedAt: toDate(d.updatedAt),
    };
  });

  const restaurantsById = new Map<string, RestaurantDoc>();
  for (const r of restaurants) restaurantsById.set(r.id, r);

  const dishesById = new Map<string, DishDoc>();
  const dishesByRestaurantId = new Map<string, DishDoc[]>();
  for (const d of dishes) {
    dishesById.set(d.id, d);
    const list = dishesByRestaurantId.get(d.restaurantId) ?? [];
    list.push(d);
    dishesByRestaurantId.set(d.restaurantId, list);
  }

  cached = {
    restaurants,
    dishes,
    restaurantsById,
    dishesById,
    dishesByRestaurantId,
    loadedAtMs: nowMs,
  };
  return cached;
}

export function resetCatalogueCache(): void {
  cached = null;
}
