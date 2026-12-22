'use client';

import { AlertTriangle, Clock, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';

export interface CartViewData {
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

export function CartPanel({
  cart,
  loading,
  error,
  onSetQuantity,
  onClear,
  onPreview,
}: {
  cart: CartViewData | null;
  loading: boolean;
  error: string | null;
  onSetQuantity: (dishId: string, quantity: number) => void;
  onClear: () => void;
  onPreview: () => void;
}) {
  if (loading && !cart) {
    return (
      <div className="card-elevated space-y-3 p-4" aria-busy="true">
        <div className="h-5 w-28 animate-pulse rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
        <div className="h-14 w-full animate-pulse rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
        <div className="h-10 w-full animate-pulse rounded" style={{ backgroundColor: 'var(--surface-muted)' }} />
      </div>
    );
  }

  return (
    <aside className="card-elevated flex flex-col gap-4 p-4" aria-label="Live cart">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <ShoppingBag className="h-4 w-4" style={{ color: 'var(--accent)' }} />
          Your cart
        </h2>
        {cart && cart.items.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-full px-2.5 text-xs font-medium hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        )}
      </div>

      {error && (
        <div
          className="rounded-lg border p-2.5 text-xs"
          style={{
            backgroundColor: 'var(--danger-bg)',
            borderColor: 'var(--danger-border)',
            color: 'var(--danger-text)',
          }}
        >
          {error}
        </div>
      )}

      {!cart || cart.items.length === 0 ? (
        <div className="py-6 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
          <p className="font-medium" style={{ color: 'var(--text)' }}>
            Your cart is empty
          </p>
          <p className="mt-1 text-xs">
            Ask Genie for something spicy, Jain, or under your budget.
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
            <span className="font-semibold" style={{ color: 'var(--text)' }}>
              {cart.restaurant_name}
            </span>
            {cart.eta_min !== null && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                {cart.eta_min} min
              </span>
            )}
          </div>

          <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {cart.items.map((item) => (
              <li key={item.dish_id} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{item.name}</p>
                  <p className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    ₹{item.unit_price} each
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div
                    className="inline-flex items-center rounded-full border"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <button
                      type="button"
                      onClick={() => onSetQuantity(item.dish_id, item.quantity - 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-l-full hover:opacity-75"
                      aria-label={`Decrease quantity of ${item.name}`}
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[20px] text-center text-xs font-semibold tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSetQuantity(item.dish_id, item.quantity + 1)}
                      className="flex h-8 w-8 items-center justify-center rounded-r-full hover:opacity-75"
                      aria-label={`Increase quantity of ${item.name}`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <span className="w-12 text-right text-sm font-semibold tabular-nums">
                    ₹{item.line_total}
                  </span>
                </div>
              </li>
            ))}
          </ul>

          {cart.warnings.map((w, i) => (
            <div
              key={i}
              className="flex items-start gap-2 rounded-lg border p-2.5 text-xs"
              style={{
                backgroundColor: 'var(--warn-bg)',
                borderColor: 'var(--warn-border)',
                color: 'var(--warn-text)',
              }}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}

          <div
            className="space-y-1.5 border-t pt-3 text-xs tabular-nums"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="flex justify-between" style={{ color: 'var(--text-muted)' }}>
              <span>Subtotal</span>
              <span>₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between" style={{ color: 'var(--text-muted)' }}>
              <span>Delivery fee</span>
              <span>₹{cart.delivery_fee}</span>
            </div>
            <div className="flex justify-between" style={{ color: 'var(--text-muted)' }}>
              <span>Taxes</span>
              <span>₹{cart.taxes}</span>
            </div>
            <div className="flex justify-between pt-1 text-sm font-bold">
              <span>Total</span>
              <span>₹{cart.total}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onPreview}
            className="min-h-[44px] w-full rounded-full text-sm font-semibold transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            Preview order · ₹{cart.total}
          </button>
        </>
      )}
    </aside>
  );
}
