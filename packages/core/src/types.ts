import { z } from 'zod';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const DISH_DIET_CLASSES = ['veg', 'egg', 'nonveg'] as const;
export type DishDietClass = (typeof DISH_DIET_CLASSES)[number];

export const CANONICAL_ALLERGENS = [
  'peanut',
  'dairy',
  'gluten',
  'tree_nut',
  'shellfish',
  'sesame',
  'soy',
  'egg',
] as const;
export type CanonicalAllergen = (typeof CANONICAL_ALLERGENS)[number];

export const SEEDED_CITIES = [
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Hyderabad',
  'Pune',
  'Chennai',
] as const;
export type SeededCity = (typeof SEEDED_CITIES)[number];

/** City-centre coordinates derived from the mean of the 20 seeded restaurants per city. */
export const CITY_CENTRES: Record<
  SeededCity,
  { lat: number; lng: number; address: string }
> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871, address: 'Bengaluru City Centre' },
  Mumbai: { lat: 19.05897, lng: 72.87822, address: 'Mumbai City Centre' },
  Delhi: { lat: 28.62248, lng: 77.21457, address: 'Delhi City Centre' },
  Hyderabad: { lat: 17.38923, lng: 78.48036, address: 'Hyderabad City Centre' },
  Pune: { lat: 18.51159, lng: 73.87447, address: 'Pune City Centre' },
  Chennai: { lat: 13.06893, lng: 80.27467, address: 'Chennai City Centre' },
};

export function resolveCity(input: string): SeededCity | null {
  const needle = input.trim().toLowerCase();
  for (const city of SEEDED_CITIES) {
    if (city.toLowerCase() === needle) return city;
  }
  return null;
}

export const UserDocSchema = z.object({
  uid: z.string().min(1),
  email: z.string().email().nullable(),
  isEval: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type UserDoc = z.infer<typeof UserDocSchema>;

export const ProfileDocSchema = z.object({
  uid: z.string().min(1),
  diet: z.enum(DIETS),
  allergens: z.array(z.enum(CANONICAL_ALLERGENS)),
  defaultBudget: z.number().int().min(50).max(100000),
  address: z.string().min(5).max(200),
  city: z.enum(SEEDED_CITIES),
  lat: z.number().finite(),
  lng: z.number().finite(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type ProfileDoc = z.infer<typeof ProfileDocSchema>;

export const ProfileInputSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().min(1)).default([]),
  defaultBudget: z.number().int().min(50).max(100000),
  address: z.string().trim().min(5).max(200),
  city: z.string().trim().min(1),
  lat: z.number().finite().optional(),
  lng: z.number().finite().optional(),
});
export type ProfileInput = z.infer<typeof ProfileInputSchema>;

export const EvalTokenInputSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string().min(1)).default([]),
  city: z.string().trim().min(1),
  budget: z.number().int().min(50).max(100000),
});
export type EvalTokenInput = z.infer<typeof EvalTokenInputSchema>;

export const RestaurantDocSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.enum(SEEDED_CITIES),
  cuisines: z.array(z.string().min(1)).min(1),
  description: z.string(),
  lat: z.number().finite(),
  lng: z.number().finite(),
  rating: z.number().min(0).max(5),
  opensAt: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  closesAt: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  isOpenOverride: z.boolean().nullable(),
  priceBand: z.number().int().min(1).max(4).optional(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type RestaurantDoc = z.infer<typeof RestaurantDocSchema>;

export const DishDocSchema = z.object({
  id: z.string().min(1),
  restaurantId: z.string().min(1),
  name: z.string().min(1),
  price: z.number().int().positive(),
  dietClass: z.enum(DISH_DIET_CLASSES),
  jainFriendly: z.boolean(),
  spiceLevel: z.number().int().min(0).max(5),
  /** Null means unknown allergen data (fail closed for allergic users). */
  allergens: z.array(z.string()).nullable(),
  prepTimeMin: z.number().int().positive(),
  rating: z.number().min(0).max(5).nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type DishDoc = z.infer<typeof DishDocSchema>;

export const CartDocSchema = z.object({
  uid: z.string().min(1),
  restaurantId: z.string().nullable(),
  items: z.record(z.string(), z.number().int().min(1).max(20)),
  version: z.number().int().positive(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type CartDoc = z.infer<typeof CartDocSchema>;

export const ApiTokenDocSchema = z.object({
  tokenHash: z.string().min(1),
  uid: z.string().min(1),
  label: z.string().max(80).optional(),
  createdAt: z.date(),
  expiresAt: z.date(),
  revokedAt: z.date().nullable(),
});
export type ApiTokenDoc = z.infer<typeof ApiTokenDocSchema>;

export interface OrderItemSnapshot {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
