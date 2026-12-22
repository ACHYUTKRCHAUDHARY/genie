import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import { normalizeAllergens } from './allergens';
import { COLLECTIONS, getDb } from './firebase';
import { SEEDED_CITIES } from './types';

const RawRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.enum(SEEDED_CITIES),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite(),
  lng: z.number().finite(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4).optional(),
});

const RawDishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()).nullable(),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5).nullable(),
});

export interface SeedSummary {
  restaurantsLoaded: number;
  dishesLoaded: number;
  restaurantsRejected: number;
  dishesRejected: number;
  unknownAllergens: string[];
  closedRestaurantIds: string[];
}

const BATCH_LIMIT = 450;

export async function seedDataset(
  dataDir = resolve(process.cwd(), 'data/twiggy_genie_v1'),
): Promise<SeedSummary> {
  const db = getDb();
  const now = Timestamp.fromDate(new Date());

  const rawRestaurants = JSON.parse(
    readFileSync(resolve(dataDir, 'restaurants.json'), 'utf8'),
  ) as unknown[];
  const rawDishes = JSON.parse(
    readFileSync(resolve(dataDir, 'dishes.json'), 'utf8'),
  ) as unknown[];

  const restaurants: Array<{ id: string; data: Record<string, unknown> }> = [];
  const closedRestaurantIds: string[] = [];
  let restaurantsRejected = 0;

  for (let i = 0; i < rawRestaurants.length; i++) {
    const parsed = RawRestaurantSchema.safeParse(rawRestaurants[i]);
    if (!parsed.success) {
      restaurantsRejected++;
      console.error(`Rejected restaurant[${i}]:`, parsed.error.issues[0]?.message);
      continue;
    }
    const r = parsed.data;
    const [opensAt, closesAt] = r.open_hours.split('-');
    const isOpenOverride = r.is_open ? null : false;
    if (!r.is_open) closedRestaurantIds.push(r.id);

    restaurants.push({
      id: r.id,
      data: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisines: [r.cuisine.trim().toLowerCase()],
        description: r.description, // kept verbatim for adversarial tests; tools never return it
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        opensAt: opensAt ?? null,
        closesAt: closesAt ?? null,
        isOpenOverride,
        ...(r.price_band !== undefined ? { priceBand: r.price_band } : {}),
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  const dishes: Array<{ id: string; data: Record<string, unknown> }> = [];
  const unknownAllergensSet = new Set<string>();
  let dishesRejected = 0;

  for (let i = 0; i < rawDishes.length; i++) {
    const parsed = RawDishSchema.safeParse(rawDishes[i]);
    if (!parsed.success) {
      dishesRejected++;
      console.error(`Rejected dish[${i}]:`, parsed.error.issues[0]?.message);
      continue;
    }
    const d = parsed.data;
    let normalizedAllergens: string[] | null = null;
    if (d.allergens !== null) {
      const res = normalizeAllergens(d.allergens);
      for (const u of res.unknown) unknownAllergensSet.add(u);
      normalizedAllergens = [...res.canonical, ...res.unknown];
    }

    dishes.push({
      id: d.id,
      data: {
        id: d.id,
        restaurantId: d.restaurant_id,
        name: d.name,
        price: d.price,
        dietClass: d.veg_type,
        jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level,
        allergens: normalizedAllergens,
        prepTimeMin: d.prep_minutes,
        rating: d.rating,
        createdAt: now,
        updatedAt: now,
      },
    });
  }

  for (let i = 0; i < restaurants.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    for (const item of restaurants.slice(i, i + BATCH_LIMIT)) {
      batch.set(db.collection(COLLECTIONS.restaurants).doc(item.id), item.data);
    }
    await batch.commit();
  }

  for (let i = 0; i < dishes.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    for (const item of dishes.slice(i, i + BATCH_LIMIT)) {
      batch.set(db.collection(COLLECTIONS.dishes).doc(item.id), item.data);
    }
    await batch.commit();
  }

  return {
    restaurantsLoaded: restaurants.length,
    dishesLoaded: dishes.length,
    restaurantsRejected,
    dishesRejected,
    unknownAllergens: [...unknownAllergensSet].sort(),
    closedRestaurantIds,
  };
}
