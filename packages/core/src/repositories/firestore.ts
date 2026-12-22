import { Timestamp } from 'firebase-admin/firestore';
import { AppError } from '../errors';
import { COLLECTIONS, getDb } from '../firebase';
import type { CartDoc, OrderItemSnapshot, OrderStatus } from '../types';

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date(0);
}

/** Always takes uid first so callers cannot read another user's cart. */
export async function getUserCart(uid: string): Promise<CartDoc> {
  const snap = await getDb().collection(COLLECTIONS.carts).doc(uid).get();
  if (!snap.exists) {
    return {
      uid,
      restaurantId: null,
      items: {},
      version: 1,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    };
  }
  const d = snap.data() ?? {};
  return {
    uid,
    restaurantId: typeof d.restaurantId === 'string' ? d.restaurantId : null,
    items: (d.items && typeof d.items === 'object' ? d.items : {}) as Record<
      string,
      number
    >,
    version: Number(d.version ?? 1),
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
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
  const snap = await getDb().collection(COLLECTIONS.orders).doc(orderId).get();
  if (!snap.exists) {
    throw new AppError(
      'NOT_FOUND',
      'Order not found.',
      'Check the order id and try again.',
      404,
    );
  }
  const d = snap.data();
  if (!d || d.uid !== uid) {
    throw new AppError(
      'NOT_FOUND',
      'Order not found.',
      'Check the order id and try again.',
      404,
    );
  }
  return {
    id: snap.id,
    uid: d.uid,
    restaurantId: String(d.restaurantId),
    items: Array.isArray(d.items) ? d.items : [],
    total: Number(d.total),
    address: String(d.address),
    status: d.status as OrderStatus,
    placedAt: toDate(d.placedAt),
    etaMin: Number(d.etaMin),
    cancelledAt: d.cancelledAt ? toDate(d.cancelledAt) : null,
    previewIdHash: String(d.previewIdHash ?? ''),
  };
}
