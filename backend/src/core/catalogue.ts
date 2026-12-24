import { dishes, getDb, restaurants } from './db';
import type { DishDoc, RestaurantDoc, SeededCity } from './types';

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
let inFlightLoad: Promise<CatalogueSnapshot> | null = null;

/**
 * Loads the catalogue (restaurants and dishes only — never user data) into
 * server memory so searches are fast and avoid repeated full-table scans.
 * Deduplicates concurrent cold loads into a single DB round-trip.
 */
export async function loadCatalogue(
  options: { force?: boolean; ttlMs?: number; nowMs?: number } = {},
): Promise<CatalogueSnapshot> {
  const nowMs = options.nowMs ?? Date.now();
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;

  if (!options.force && cached && nowMs - cached.loadedAtMs < ttlMs) {
    return cached;
  }
  if (!options.force && inFlightLoad) {
    return inFlightLoad;
  }

  const promise = (async () => {
    const db = getDb();
    const [restRows, dishRows] = await Promise.all([
      db.select().from(restaurants),
      db.select().from(dishes),
    ]);

    const restaurantDocs: RestaurantDoc[] = restRows.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city as SeededCity,
      cuisines: r.cuisines,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      opensAt: r.opensAt,
      closesAt: r.closesAt,
      isOpenOverride: r.isOpenOverride,
      ...(r.priceBand !== null ? { priceBand: r.priceBand } : {}),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));

    const dishDocs: DishDoc[] = dishRows.map((d) => ({
      id: d.id,
      restaurantId: d.restaurantId,
      name: d.name,
      price: d.price,
      dietClass: d.dietClass as DishDoc['dietClass'],
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens,
      prepTimeMin: d.prepTimeMin,
      rating: d.rating,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    }));

    const restaurantsById = new Map<string, RestaurantDoc>();
    for (const r of restaurantDocs) restaurantsById.set(r.id, r);

    const dishesById = new Map<string, DishDoc>();
    const dishesByRestaurantId = new Map<string, DishDoc[]>();
    for (const d of dishDocs) {
      dishesById.set(d.id, d);
      const list = dishesByRestaurantId.get(d.restaurantId) ?? [];
      list.push(d);
      dishesByRestaurantId.set(d.restaurantId, list);
    }

    cached = {
      restaurants: restaurantDocs,
      dishes: dishDocs,
      restaurantsById,
      dishesById,
      dishesByRestaurantId,
      loadedAtMs: nowMs,
    };
    return cached;
  })();

  inFlightLoad = promise;
  try {
    return await promise;
  } finally {
    if (inFlightLoad === promise) inFlightLoad = null;
  }
}

export function resetCatalogueCache(): void {
  cached = null;
  inFlightLoad = null;
}
