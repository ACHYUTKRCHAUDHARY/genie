'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Clock, Flame, Leaf, Send, ShieldCheck, ShoppingBag, Sparkles, X } from 'lucide-react';
import { CartPanel, type CartViewData } from './CartPanel';
import { DishCard, type DishCardItem } from './DishCard';
import { OrderCard } from './OrderCard';
import { PreviewCard, type PreviewCardData } from './PreviewCard';
import { ToolRow, type ToolTraceEntry } from './ToolRow';
import { TopNav } from './TopNav';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools?: ToolTraceEntry[];
  dishes?: DishCardItem[];
  orderId?: string;
  orderTotal?: number;
}

interface ProfileSummary {
  diet: string;
  allergens: string[];
  city: string;
  defaultBudget: number;
}

const EXAMPLES = [
  { text: 'Something spicy under ₹300 in 30 minutes, no peanuts', tag: 'Popular' },
  { text: 'Light Jain dinner under ₹350', tag: 'Jain' },
  { text: 'Dairy-free vegetarian meal under ₹400', tag: 'Allergy-safe' },
];

const QUICK_FILTERS = [
  { label: 'Under ₹300', prompt: 'Safe options under ₹300', icon: Sparkles },
  { label: 'Spicy', prompt: 'Something spicy under ₹350', icon: Flame },
  { label: 'Jain', prompt: 'Jain-friendly dishes under ₹350', icon: Leaf },
  { label: '< 30 min', prompt: 'Fast delivery in 30 minutes under ₹350', icon: Clock },
];

export function GenieShell() {
  const [chatId] = useState(() => `chat_${Date.now()}`);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [cart, setCart] = useState<CartViewData | null>(null);
  const [cartLoading, setCartLoading] = useState(true);
  const [cartError, setCartError] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewCardData | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const refreshCart = useCallback(async () => {
    setCartError(null);
    try {
      const res = await fetch('/api/cart');
      if (res.status === 401) {
        setNeedsAuth(true);
        return;
      }
      if (!res.ok) throw new Error('Could not load cart.');
      setCart((await res.json()) as CartViewData);
      setNeedsAuth(false);
    } catch (err) {
      setCartError(err instanceof Error ? err.message : 'Cart load failed.');
    } finally {
      setCartLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshCart();
    fetch('/api/profile')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { profile?: ProfileSummary } | null) => {
        if (d?.profile) setProfile(d.profile);
      })
      .catch(() => {});
  }, [refreshCart]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, preview]);

  async function handleSend(rawText?: string) {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;
    setInput('');
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', text }]);
    setSending(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chatId, message: text }),
      });

      if (res.status === 401) {
        setNeedsAuth(true);
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: 'Please sign in first and save your diet, city, and address on the Profile page.',
          },
        ]);
        return;
      }

      const data = (await res.json()) as {
        reply?: string;
        dishes?: DishCardItem[];
        tools?: ToolTraceEntry[];
        order?: { order_id?: string; total?: number };
        cartUpdated?: boolean;
        error?: { message?: string };
      };

      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: data.error?.message ?? 'Could not reach Genie right now. Please try again.',
          },
        ]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: data.reply ?? 'Done.',
          tools: data.tools,
          dishes: data.dishes,
          orderId: data.order?.order_id,
          orderTotal: data.order?.total,
        },
      ]);

      if (data.cartUpdated) {
        await refreshCart();
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: 'Network error. Your message history is kept — please retry.',
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function handleAddDish(dishId: string) {
    setAddingId(dishId);
    setCartError(null);
    setPreview(null);
    try {
      const res = await fetch('/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dish_id: dishId, quantity: 1 }),
      });
      const json = (await res.json()) as CartViewData & { error?: { message?: string } };
      if (!res.ok) {
        setCartError(json.error?.message ?? 'Could not add dish.');
        return;
      }
      setCart(json);
    } finally {
      setAddingId(null);
    }
  }

  async function handleSetQuantity(dishId: string, quantity: number) {
    setPreview(null);
    setCartError(null);
    const res = await fetch('/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dish_id: dishId, quantity: Math.max(0, quantity), mode: 'set' }),
    });
    const json = (await res.json()) as CartViewData & { error?: { message?: string } };
    if (!res.ok) {
      setCartError(json.error?.message ?? 'Could not update cart.');
      return;
    }
    setCart(json);
  }

  async function handleClearCart() {
    setPreview(null);
    const res = await fetch('/api/cart', { method: 'DELETE' });
    if (res.ok) setCart((await res.json()) as CartViewData);
  }

  async function handlePreviewOrder() {
    setCartError(null);
    const res = await fetch('/api/orders/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    const json = (await res.json()) as {
      confirmation_id: string;
      expires_at: string;
      items: Array<{ dishId: string; name: string; unitPrice: number; quantity: number }>;
      total: number;
      eta_min: number;
      address: string;
      warnings: string[];
      needs_high_value_ack: boolean;
      error?: { message?: string };
    };
    if (!res.ok) {
      setCartError(json.error?.message ?? 'Could not preview order.');
      return;
    }
    setSheetOpen(false);
    setPreview({
      confirmationId: json.confirmation_id,
      expiresAt: json.expires_at,
      items: json.items,
      total: json.total,
      etaMin: json.eta_min,
      address: json.address,
      warnings: json.warnings,
      needsHighValueAck: json.needs_high_value_ack,
      highValuePrompted: false,
    });
  }

  async function handleConfirmOrder() {
    if (!preview || confirming) return;
    if (preview.needsHighValueAck && !preview.highValuePrompted) {
      setPreview({ ...preview, highValuePrompted: true });
      return;
    }

    setConfirming(true);
    try {
      const res = await fetch('/api/chat/confirm', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          confirmationId: preview.confirmationId,
          acknowledgeHighValue: preview.needsHighValueAck && preview.highValuePrompted,
        }),
      });
      const json = (await res.json()) as {
        order?: { order_id: string; total: number };
        error?: { message?: string };
      };
      if (!res.ok || !json.order) {
        setCartError(json.error?.message ?? 'Order could not be placed.');
        return;
      }
      setPreview(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `o_${Date.now()}`,
          role: 'assistant',
          text: 'Your order is placed! Track it live below.',
          orderId: json.order!.order_id,
          orderTotal: json.order!.total,
        },
      ]);
      await refreshCart();
    } finally {
      setConfirming(false);
    }
  }

  const itemCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav showLogout={!needsAuth} />

      <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-6 px-4 py-4 pb-28 lg:grid-cols-[1fr_360px] lg:pb-6">
        {/* Chat column */}
        <section className="flex flex-col gap-4" aria-label="Genie chat">
          {/* Active safety bar */}
          {profile && (
            <Link
              href="/profile"
              className="flex flex-wrap items-center justify-between gap-2 rounded-full border px-4 py-2 text-xs transition-colors hover:opacity-90"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--surface)',
              }}
            >
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--veg)' }} aria-hidden="true" />
                <span className="capitalize">{profile.diet}</span>
                <span style={{ color: 'var(--text-muted)' }}>·</span>
                <span>
                  {profile.allergens.length > 0
                    ? `Blocking ${profile.allergens.join(', ')}`
                    : 'No allergies listed'}
                </span>
                <span style={{ color: 'var(--text-muted)' }}>·</span>
                <span>{profile.city}</span>
              </span>
              <span className="font-semibold" style={{ color: 'var(--accent)' }}>
                Edit
              </span>
            </Link>
          )}

          {needsAuth && (
            <div
              className="card-elevated flex flex-wrap items-center justify-between gap-3 p-4 text-sm"
              style={{ borderColor: 'var(--accent)' }}
            >
              <div>
                <p className="font-bold">Sign in to order with Genie</p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Your diet, allergy rules, and cart are protected per account.
                </p>
              </div>
              <div className="flex gap-2">
                <Link
                  href="/login"
                  className="inline-flex min-h-[40px] items-center rounded-full border px-4 text-xs font-semibold"
                  style={{ borderColor: 'var(--border)' }}
                >
                  Log in
                </Link>
                <Link
                  href="/signup"
                  className="inline-flex min-h-[40px] items-center rounded-full px-4 text-xs font-bold"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                >
                  Sign up
                </Link>
              </div>
            </div>
          )}

          {/* Thread */}
          <div className="flex-1 space-y-4" aria-live="polite">
            {messages.length === 0 ? (
              <div className="scene-3d py-6 text-center sm:py-10">
                <div
                  className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl shadow-sm"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <Sparkles className="h-7 w-7" aria-hidden="true" />
                </div>
                <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
                  What are you craving today?
                </h1>
                <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  Every dish is verified against your diet, allergies, budget, and delivery ETA before it reaches your cart.
                </p>

                <div className="mx-auto mt-6 grid max-w-lg grid-cols-1 gap-2.5 text-left">
                  {EXAMPLES.map((ex) => (
                    <button
                      key={ex.text}
                      type="button"
                      onClick={() => handleSend(ex.text)}
                      className="card-3d flex min-h-[52px] items-center justify-between gap-3 px-4 py-3 text-sm font-medium"
                    >
                      <span>“{ex.text}”</span>
                      <span
                        className="shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                      >
                        {ex.tag}
                      </span>
                    </button>
                  ))}
                </div>

                <p className="mx-auto mt-5 max-w-sm text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Allergen data comes from the restaurant dataset and may be incomplete. For severe allergies, confirm with the restaurant.
                </p>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col gap-2.5 ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className="max-w-[88%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow-sm"
                    style={
                      m.role === 'user'
                        ? { backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }
                        : {
                            backgroundColor: 'var(--surface)',
                            border: '1px solid var(--border)',
                            color: 'var(--text)',
                          }
                    }
                  >
                    {m.text}
                  </div>

                  {m.tools && m.tools.length > 0 && (
                    <div className="w-full max-w-[92%] space-y-1.5">
                      {m.tools.map((t) => (
                        <ToolRow key={t.id} entry={t} />
                      ))}
                    </div>
                  )}

                  {m.dishes && m.dishes.length > 0 && (
                    <div className="scene-3d grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
                      {m.dishes.map((d) => (
                        <DishCard
                          key={d.id}
                          dish={d}
                          adding={addingId === d.id}
                          onAdd={handleAddDish}
                        />
                      ))}
                    </div>
                  )}

                  {m.orderId && (
                    <div className="w-full max-w-md">
                      <OrderCard orderId={m.orderId} initialTotal={m.orderTotal} />
                    </div>
                  )}
                </div>
              ))
            )}

            {preview && (
              <div className="max-w-md">
                <PreviewCard
                  preview={preview}
                  submitting={confirming}
                  onConfirm={handleConfirmOrder}
                  onCancel={() => setPreview(null)}
                />
              </div>
            )}

            {sending && (
              <div className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-medium" style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)' }}>
                <span className="h-2 w-2 animate-pulse rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
                Genie is checking safe options...
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Quick filters + Sticky Composer */}
          <div className="sticky bottom-20 space-y-2 lg:bottom-4">
            <div className="flex gap-2 overflow-x-auto pb-1">
              {QUICK_FILTERS.map((f) => {
                const Icon = f.icon;
                return (
                  <button
                    key={f.label}
                    type="button"
                    disabled={sending}
                    onClick={() => handleSend(f.prompt)}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors hover:opacity-85 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--surface)',
                      borderColor: 'var(--border)',
                      color: 'var(--text)',
                    }}
                  >
                    <Icon className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} aria-hidden="true" />
                    {f.label}
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="card-elevated flex items-center gap-2 p-2 backdrop-blur-md"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--surface) 92%, transparent)',
              }}
            >
              <label htmlFor="genie-input" className="sr-only">
                Ask Genie to find or edit food
              </label>
              <input
                id="genie-input"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Order something spicy under ₹300..."
                className="min-h-[44px] flex-1 bg-transparent px-3 text-sm outline-none"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full px-4 text-sm font-bold transition-transform active:scale-95 disabled:opacity-40"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                aria-label="Send message"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          </div>
        </section>

        {/* Desktop live cart rail */}
        <div className="hidden lg:block">
          <div className="sticky top-20">
            <CartPanel
              cart={cart}
              loading={cartLoading}
              error={cartError}
              budgetLimit={profile?.defaultBudget}
              onSetQuantity={handleSetQuantity}
              onClear={handleClearCart}
              onPreview={handlePreviewOrder}
            />
          </div>
        </div>
      </div>

      {/* Mobile bottom cart bar (375px friendly) */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t p-3 lg:hidden" style={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)' }}>
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className="flex min-h-[48px] w-full items-center justify-between rounded-full px-5 text-sm font-bold shadow-sm"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
        >
          <span className="inline-flex items-center gap-2">
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            {itemCount > 0 ? `${itemCount} item${itemCount === 1 ? '' : 's'} in cart` : 'View cart'}
          </span>
          <span className="tabular-nums">₹{cart?.total ?? 0}</span>
        </button>
      </div>

      {/* Mobile cart bottom sheet */}
      {sheetOpen && (
        <div className="fixed inset-0 z-40 flex items-end bg-black/50 lg:hidden" role="dialog" aria-modal="true" aria-label="Cart drawer">
          <div className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl p-4" style={{ backgroundColor: 'var(--bg)' }}>
            <div className="mb-3 flex justify-end">
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border"
                style={{ borderColor: 'var(--border)' }}
                aria-label="Close cart"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <CartPanel
              cart={cart}
              loading={cartLoading}
              error={cartError}
              budgetLimit={profile?.defaultBudget}
              onSetQuantity={handleSetQuantity}
              onClear={handleClearCart}
              onPreview={handlePreviewOrder}
            />
          </div>
        </div>
      )}
    </div>
  );
}
