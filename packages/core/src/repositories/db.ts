import { eq } from 'drizzle-orm';
import { cartItems, carts, getDb, orderItems, orders } from '../db';
import { AppError } from '../errors';
import type { CartDoc, OrderItemSnapshot, OrderStatus } from '../types';

/** Always takes uid first so callers cannot read another user's cart. */
export async function getUserCart(uid: string): Promise<CartDoc> {
  const db = getDb();
  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, uid))
    .limit(1);

  if (!cart) {
    return {
      uid,
      restaurantId: null,
      items: {},
      version: 1,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  }

  const rows = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  const items: Record<string, number> = {};
  for (const row of rows) {
    items[row.dishId] = row.quantity;
  }

  return {
    uid,
    restaurantId: cart.restaurantId,
    items,
    version: cart.version,
    createdAt: cart.createdAt,
    updatedAt: cart.updatedAt,
  };
}

export interface StoredOrderDoc {
  id: string;
  uid: string;
  restaurantId: string;
  items: OrderItemSnapshot[];
  total: number;
  address: string;
  status: OrderStatus;
  placedAt: Date;
  etaMin: number;
  cancelledAt: Date | null;
  previewIdHash: string;
}

/**
 * Returns NOT_FOUND for both missing orders and orders owned by another user,
 * so callers cannot probe whether an order id exists.
 */
export async function getUserOrder(
  uid: string,
  orderId: string,
): Promise<StoredOrderDoc> {
  const db = getDb();
  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!order || order.userId !== uid) {
    throw new AppError(
      'NOT_FOUND',
      'Order not found.',
      'Check the order id and try again.',
      404,
    );
  }

  const rows = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  return {
    id: order.id,
    uid: order.userId,
    restaurantId: order.restaurantId,
    items: rows.map((r) => ({
      dishId: r.dishId,
      name: r.name,
      unitPrice: r.unitPrice,
      quantity: r.quantity,
    })),
    total: order.total,
    address: order.address,
    status: order.status as OrderStatus,
    placedAt: order.placedAt,
    etaMin: order.etaMin,
    cancelledAt: order.cancelledAt,
    previewIdHash: order.previewIdHash,
  };
}
