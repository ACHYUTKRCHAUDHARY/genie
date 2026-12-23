'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Check, Copy, Plus, ShieldCheck, Trash2, Users } from 'lucide-react';
import { OrderCard } from '@/components/OrderCard';
import { TopNav } from '@/components/TopNav';

interface GroupCartResponse {
  id: string;
  invite_code: string;
  restaurant_name: string | null;
  strict_safety: boolean;
  status: 'OPEN' | 'LOCKED' | 'PLACED';
  order_id: string | null;
  is_host: boolean;
  current_user_id: string;
  safety: {
    diet: string;
    allergens: string[];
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
  total: number;
  needs_high_value_ack: boolean;
}

export default function GroupCartPage() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const [cart, setCart] = useState<GroupCartResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dishId, setDishId] = useState('');
  const [adding, setAdding] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [highValuePrompted, setHighValuePrompted] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/group/${encodeURIComponent(code)}`);
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      const data = (await res.json()) as GroupCartResponse & { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? 'Group order not found.');
        return;
      }
      setCart(data);
    } finally {
      setLoading(false);
    }
  }, [code, router]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCopy() {
    if (typeof window === 'undefined') return;
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!dishId.trim()) return;
    setAdding(true);
    setError(null);
    setHighValuePrompted(false);
    try {
      const res = await fetch(`/api/group/${encodeURIComponent(code)}/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dish_id: dishId.trim(), quantity: 1 }),
      });
      const data = (await res.json()) as GroupCartResponse & { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? 'Could not add dish.');
        return;
      }
      setCart(data);
      setDishId('');
    } finally {
      setAdding(false);
    }
  }

  async function handleRemove(id: string) {
    setError(null);
    setHighValuePrompted(false);
    const res = await fetch(`/api/group/${encodeURIComponent(code)}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dish_id: id, quantity: 0, mode: 'set' }),
    });
    const data = (await res.json()) as GroupCartResponse & { error?: { message?: string } };
    if (!res.ok) {
      setError(data.error?.message ?? 'Could not remove item.');
      return;
    }
    setCart(data);
  }

  async function handlePlace() {
    if (!cart || placing) return;
    if (cart.needs_high_value_ack && !highValuePrompted) {
      setHighValuePrompted(true);
      return;
    }
    setPlacing(true);
    setError(null);
    try {
      const res = await fetch(`/api/group/${encodeURIComponent(code)}/place`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          acknowledge_high_value: cart.needs_high_value_ack && highValuePrompted,
        }),
      });
      const data = (await res.json()) as { order_id?: string; error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? 'Could not place group order.');
        return;
      }
      await load();
    } finally {
      setPlacing(false);
    }
  }

  return (
    <div className="ambient-glow flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-5 px-4 py-6">
        {loading ? (
          <div className="card-elevated p-6 text-sm" style={{ color: 'var(--text-muted)' }}>
            Loading group order...
          </div>
        ) : !cart ? (
          <div className="card-elevated p-6 text-sm" style={{ color: 'var(--danger-text)' }}>
            {error ?? 'Group order not found.'}
          </div>
        ) : (
          <>
            <div className="card-elevated flex flex-wrap items-center justify-between gap-3 p-5">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--accent)' }}>
                  <Users className="h-3.5 w-3.5" />
                  Group order · {cart.safety.participant_count} participant{cart.safety.participant_count === 1 ? '' : 's'}
                </p>
                <h1 className="mt-1 text-xl font-bold">
                  {cart.restaurant_name ?? 'Pick the first dish'}
                </h1>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-4 text-xs font-semibold"
                style={{ borderColor: 'var(--border)' }}
              >
                {copied ? <Check className="h-3.5 w-3.5" style={{ color: 'var(--veg)' }} /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied link' : 'Copy share link'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 text-xs" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}>
              <ShieldCheck className="h-4 w-4 shrink-0" style={{ color: 'var(--veg)' }} />
              <span className="font-semibold">
                {cart.strict_safety ? 'Strict group safety ON' : 'Per-item safety'}
              </span>
              <span style={{ color: 'var(--text-muted)' }}>·</span>
              <span className="capitalize">{cart.safety.diet}</span>
              <span style={{ color: 'var(--text-muted)' }}>·</span>
              <span>
                {cart.safety.allergens.length > 0
                  ? `Blocking ${cart.safety.allergens.join(', ')}`
                  : 'No allergens listed'}
              </span>
            </div>

            {error && (
              <div
                className="rounded-lg border p-3 text-xs"
                style={{
                  backgroundColor: 'var(--danger-bg)',
                  borderColor: 'var(--danger-border)',
                  color: 'var(--danger-text)',
                }}
                role="alert"
              >
                {error}
              </div>
            )}

            {cart.status === 'OPEN' && (
              <form onSubmit={handleAdd} className="card-elevated flex gap-2 p-3">
                <input
                  type="text"
                  value={dishId}
                  onChange={(e) => setDishId(e.target.value)}
                  placeholder="Enter dish ID (e.g. D0001)"
                  className="min-h-[42px] flex-1 rounded-lg border px-3 text-sm"
                  style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
                />
                <button
                  type="submit"
                  disabled={adding || !dishId.trim()}
                  className="inline-flex min-h-[42px] items-center gap-1 rounded-lg px-4 text-xs font-bold disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                >
                  <Plus className="h-4 w-4" />
                  Add
                </button>
              </form>
            )}

            <div className="card-elevated space-y-3 p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Items</h2>
                <span className="text-sm font-bold tabular-nums">Total ₹{cart.total}</span>
              </div>

              {cart.items.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  No items yet. Add a dish above to lock in the restaurant.
                </p>
              ) : (
                <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {cart.items.map((item) => (
                    <li key={`${item.user_id}-${item.dish_id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                      <div>
                        <p className="font-medium">{item.name} × {item.quantity}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {item.user_id === cart.current_user_id ? 'Added by you' : `Member ${item.user_id.slice(0, 8)}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold tabular-nums">₹{item.line_total}</span>
                        {cart.status === 'OPEN' && item.user_id === cart.current_user_id && (
                          <button
                            type="button"
                            onClick={() => handleRemove(item.dish_id)}
                            aria-label={`Remove ${item.name}`}
                            className="p-1.5 opacity-70 hover:opacity-100"
                          >
                            <Trash2 className="h-4 w-4" style={{ color: 'var(--danger-text)' }} />
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {cart.status === 'OPEN' && cart.items.length > 0 && cart.is_host && (
                <button
                  type="button"
                  disabled={placing}
                  onClick={handlePlace}
                  className="min-h-[44px] w-full rounded-full text-sm font-bold disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                >
                  {placing
                    ? 'Placing group order...'
                    : cart.needs_high_value_ack && highValuePrompted
                      ? `Confirm again & place ₹${cart.total}`
                      : `Place group order (₹${cart.total})`}
                </button>
              )}

              {cart.status === 'OPEN' && !cart.is_host && (
                <p className="text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                  Only the host can place this group order.
                </p>
              )}
            </div>

            {cart.status === 'PLACED' && cart.order_id && (
              <OrderCard orderId={cart.order_id} initialTotal={cart.total} />
            )}
          </>
        )}
      </main>
    </div>
  );
}
