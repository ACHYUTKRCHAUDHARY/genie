import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  createApiToken,
  createEvalUserAndToken,
  getDb,
  getProfile,
  getUserCart,
  getUserOrder,
  loadCatalogue,
  orders,
  resetCatalogueCache,
  revokeApiToken,
  saveProfile,
  seedDataset,
  verifyBearerToken,
} from './index';

describe('Phase 1 PostgreSQL integration', () => {
  it('requires DATABASE_URL to run against PostgreSQL', () => {
    expect(process.env.DATABASE_URL).toBeTruthy();
  });

  it('seeds 120 restaurants and 3,000 dishes idempotently', async () => {
    const first = await seedDataset();
    expect(first.restaurantsLoaded).toBe(120);
    expect(first.dishesLoaded).toBe(3000);
    expect(first.restaurantsRejected).toBe(0);
    expect(first.dishesRejected).toBe(0);
    expect(first.unknownAllergens).toEqual([]);
    expect(first.closedRestaurantIds.length).toBeGreaterThanOrEqual(9);

    const second = await seedDataset();
    expect(second.restaurantsLoaded).toBe(120);
    expect(second.dishesLoaded).toBe(3000);

    resetCatalogueCache();
    const cat = await loadCatalogue({ force: true });
    expect(cat.restaurants).toHaveLength(120);
    expect(cat.dishes).toHaveLength(3000);
    expect(cat.restaurantsById.get('R013')?.isOpenOverride).toBe(false);
    expect(cat.dishesById.get('D0001')?.name).toBeTruthy();
  }, 30_000);

  it('creates isolated eval users with working bearer tokens', async () => {
    const a = await createEvalUserAndToken({
      diet: 'eggetarian',
      allergens: ['groundnut'],
      city: 'bengaluru',
      budget: 500,
    });
    const b = await createEvalUserAndToken({
      diet: 'veg',
      allergens: ['dairy'],
      city: 'Mumbai',
      budget: 400,
    });

    expect(a.uid).not.toBe(b.uid);
    expect(a.token.startsWith('twg_')).toBe(true);

    const verifiedA = await verifyBearerToken(`Bearer ${a.token}`);
    expect(verifiedA.uid).toBe(a.uid);

    const profileA = await getProfile(a.uid);
    expect(profileA?.diet).toBe('eggetarian');
    expect(profileA?.allergens).toEqual(['peanut']);
    expect(profileA?.city).toBe('Bengaluru');
  });

  it('rejects unknown city and unknown allergens in eval token creation', async () => {
    await expect(
      createEvalUserAndToken({
        diet: 'veg',
        allergens: [],
        city: 'UnknownCity',
        budget: 500,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', statusCode: 400 });

    await expect(
      createEvalUserAndToken({
        diet: 'veg',
        allergens: ['unicorn_dust'],
        city: 'Pune',
        budget: 500,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', statusCode: 400 });
  });

  it('rejects missing, revoked, and expired bearer tokens', async () => {
    const { uid } = await createEvalUserAndToken({
      diet: 'veg',
      allergens: [],
      city: 'Delhi',
      budget: 300,
    });

    await expect(verifyBearerToken(undefined)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      statusCode: 401,
    });

    const revocable = await createApiToken(uid, { label: 'revokeme' });
    await revokeApiToken(uid, revocable.tokenHash);
    await expect(
      verifyBearerToken(`Bearer ${revocable.token}`),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED', statusCode: 401 });

    const expired = await createApiToken(uid, {
      ttlMs: 1000,
      now: new Date(Date.now() - 10_000),
    });
    await expect(
      verifyBearerToken(`Bearer ${expired.token}`),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED', statusCode: 401 });
  });

  it('bumps cart version on profile save and enforces cross-user isolation', async () => {
    const userA = await createEvalUserAndToken({
      diet: 'veg',
      allergens: [],
      city: 'Hyderabad',
      budget: 400,
    });
    const userB = await createEvalUserAndToken({
      diet: 'nonveg',
      allergens: [],
      city: 'Chennai',
      budget: 600,
    });

    const beforeCart = await getUserCart(userA.uid);
    expect(beforeCart.version).toBe(1);

    await saveProfile(userA.uid, {
      diet: 'jain',
      allergens: ['paneer'],
      defaultBudget: 350,
      address: '12 Jubilee Hills Road',
      city: 'Hyderabad',
    });

    const afterCart = await getUserCart(userA.uid);
    expect(afterCart.version).toBe(2);
    const updatedProfile = await getProfile(userA.uid);
    expect(updatedProfile?.allergens).toEqual(['dairy']);

    // Cross-user order isolation: returns NOT_FOUND, same as missing order.
    const orderId = `order_test_isolation_${randomUUID()}`;
    await getDb()
      .insert(orders)
      .values({
        id: orderId,
        userId: userB.uid,
        restaurantId: 'R001',
        total: 100,
        address: 'Chennai City Centre',
        status: 'PLACED',
        placedAt: new Date(),
        etaMin: 25,
        prepTimeMin: 15,
        cancelledAt: null,
        previewIdHash: `hash_b_${randomUUID()}`,
      });

    try {
      await expect(getUserOrder(userA.uid, orderId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
        statusCode: 404,
      });
      const ownOrder = await getUserOrder(userB.uid, orderId);
      expect(ownOrder.id).toBe(orderId);
    } finally {
      await getDb().delete(orders).where(eq(orders.id, orderId));
    }
  });
});
