'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Clock,
  Dice5,
  Flame,
  Info,
  Leaf,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { CartPanel, type CartViewData } from './CartPanel';
import { DishCard, type DishCardItem } from './DishCard';
import { formatOrderStatusUpdate, OrderCard } from './OrderCard';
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

interface UsualDishItem extends DishCardItem {
  restaurant_name: string;
  order_count: number;
}

const FILTER_CHIPS = [
  { id: 'under300', label: 'Under ₹300', icon: Sparkles },
  { id: 'spicy', label: 'Spicy', icon: Flame },
  { id: 'jain', label: 'Jain', icon: Leaf },
  { id: 'fast', label: '< 30 min', icon: Clock },
  { id: 'peanutFree', label: 'Peanut-free', icon: ShieldCheck },
  { id: 'dairyFree', label: 'Dairy-free', icon: Zap },
] as const;

export function GenieShell() {
  const [chatId] = useState(() => `chat_${Date.now()}`);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [activeFilters, setActiveFilters] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [shuffling, setShuffling] = useState(false);
  const [showAllergenInfo, setShowAllergenInfo] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [cart, setCart] = useState<CartViewData | null>(null);
  const [cartLoading, setCartLoading] = useState(true);
  const [cartError, setCartError] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [usuals, setUsuals] = useState<UsualDishItem[]>([]);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewCardData | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const w = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    setVoiceSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => {
      recognitionRef.current?.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const speakText = useCallback(
    (text: string) => {
      if (!speakReplies || typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-IN';
      window.speechSynthesis.speak(utterance);
    },
    [speakReplies],
  );

  const heroCopy = useMemo(() => {
    const h = new Date().getHours();
    if (h >= 22 || h < 5) {
      return {
        eyebrow: 'Late-night Genie',
        title: 'Midnight munchies, checked.',
        prompts: [
          { text: 'Quick late-night snack under ₹250 in 25 minutes', tag: 'Late-night' },
          { text: 'Something spicy under ₹300, no peanuts', tag: 'Popular' },
          { text: 'Light veg bowl under ₹300', tag: 'Easy' },
        ],
      };
    }
    if (h >= 5 && h < 11) {
      return {
        eyebrow: 'Morning Genie',
        title: 'Fresh start, zero guesswork.',
        prompts: [
          { text: 'Light vegetarian breakfast under ₹250 in 25 minutes', tag: 'Morning' },
          { text: 'South Indian breakfast under ₹200', tag: 'Fast' },
          { text: 'Dairy-free morning meal under ₹300', tag: 'Allergy-safe' },
        ],
      };
    }
    if (h >= 11 && h < 16) {
      return {
        eyebrow: 'Lunch Rush Genie',
        title: 'Fast lunch before your next call?',
        prompts: [
          { text: 'Something spicy under ₹300 in 30 minutes, no peanuts', tag: 'Popular' },
          { text: 'Quick veg lunch meal under ₹280', tag: 'Fast' },
          { text: 'Light Jain lunch under ₹350', tag: 'Jain' },
        ],
      };
    }
    return {
      eyebrow: 'Evening Cravings',
      title: 'What are you craving tonight?',
      prompts: [
        { text: 'Something spicy under ₹300 in 30 minutes, no peanuts', tag: 'Popular' },
        { text: 'Light Jain dinner under ₹350', tag: 'Jain' },
        { text: 'Dairy-free vegetarian meal under ₹400', tag: 'Allergy-safe' },
      ],
    };
  }, []);

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }, []);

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
    fetch('/api/orders/usual?limit=4')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { items?: UsualDishItem[] } | null) => {
        if (d?.items) setUsuals(d.items);
      })
      .catch(() => {});
  }, [refreshCart]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, preview]);

  function toggleFilter(id: string) {
    const next = activeFilters.includes(id)
      ? activeFilters.filter((f) => f !== id)
      : [...activeFilters, id];
    setActiveFilters(next);

    if (next.length === 0) {
      setInput('');
      return;
    }
    const parts: string[] = [];
    if (next.includes('spicy')) parts.push('spicy');
    if (next.includes('jain')) parts.push('Jain');
    if (next.includes('dairyFree')) parts.push('dairy-free');
    let prompt = `Order ${parts.join(' ')} dish`.replace(/\s+/g, ' ').trim();
    if (next.includes('under300')) prompt += ' under ₹300';
    if (next.includes('fast')) prompt += ' in 30 minutes';
    if (next.includes('peanutFree')) prompt += ', no peanuts';
    setInput(prompt);
  }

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

      const replyText = data.reply ?? 'Done.';
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: replyText,
          tools: data.tools,
          dishes: data.dishes,
          orderId: data.order?.order_id,
          orderTotal: data.order?.total,
        },
      ]);
      speakText(replyText);

      if (data.cartUpdated) await refreshCart();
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
      setShuffling(false);
    }
  }

  function toggleVoiceInput() {
    if (!voiceSupported) {
      flashToast('Voice input is not supported in this browser.');
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    type SpeechRecognitionCtor = new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() ?? '';
      if (transcript) {
        // Transcript always flows through normal handleSend -> server confirmation gate.
        void handleSend(transcript);
      }
    };
    rec.onerror = () => {
      setListening(false);
      flashToast('Could not hear that clearly. Please try again.');
    };
    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  function handleSurpriseMe() {
    if (sending || shuffling) return;
    setShuffling(true);
    const prompt = input.trim() || 'Safe popular dish under ₹350 in 30 minutes';
    setTimeout(() => {
      handleSend(prompt);
    }, 350);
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
      flashToast(`Added to cart • ₹${json.total} total`);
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
      flashToast('Order confirmed & placed!');
      await refreshCart();
    } finally {
      setConfirming(false);
    }
  }

  const handleOrderStatusChange = useCallback(
    (orderId: string, status: string, etaMin: number) => {
      const updateText = formatOrderStatusUpdate(orderId, status, etaMin);
      setMessages((prev) => [
        ...prev,
        {
          id: `os_${orderId}_${status}`,
          role: 'assistant',
          text: updateText,
        },
      ]);
      flashToast(
        status === 'DELIVERED'
          ? 'Order delivered!'
          : status === 'CANCELLED'
            ? 'Order cancelled'
            : `Order update: ${status.replace(/_/g, ' ').toLowerCase()}`,
      );
    },
    [flashToast],
  );

  const itemCount = cart?.items.reduce((s, i) => s + i.quantity, 0) ?? 0;

  return (
    <div className="ambient-glow flex min-h-screen flex-col">
      <TopNav showLogout={!needsAuth} />

      {toast && (
        <div className="anim-pop fixed left-1/2 top-20 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium shadow-2xl backdrop-blur-md" style={{ backgroundColor: 'var(--surface)', borderColor: 'rgba(34,197,94,0.45)', color: '#86efac' }}>
          <Check className="h-4 w-4 shrink-0" style={{ color: 'var(--veg)' }} />
          <span>{toast}</span>
        </div>
      )}

      <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 gap-6 px-4 py-5 pb-28 lg:grid-cols-[1fr_360px] lg:pb-8">
        <section className="flex flex-col gap-5" aria-label="Genie chat">
          {/* Active safety bar */}
          {profile && (
            <Link
              href="/profile"
              className="flex flex-wrap items-center justify-between gap-2 rounded-full border px-4 py-2 text-xs transition-opacity hover:opacity-90"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface)' }}
            >
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--veg)' }} />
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
              <span className="font-semibold" style={{ color: 'var(--accent)' }}>Edit</span>
            </Link>
          )}

          {needsAuth && (
            <div className="card-elevated flex flex-wrap items-center justify-between gap-3 p-4 text-sm" style={{ borderColor: 'rgba(249,115,22,0.4)' }}>
              <div>
                <p className="font-bold">Sign in to order with Genie</p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Your diet, allergy rules, and cart are protected per account.
                </p>
              </div>
              <div className="flex gap-2">
                <Link href="/login" className="inline-flex min-h-[40px] items-center rounded-full border px-4 text-xs font-semibold" style={{ borderColor: 'var(--border)' }}>
                  Log in
                </Link>
                <Link href="/signup" className="inline-flex min-h-[40px] items-center rounded-full px-4 text-xs font-bold" style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}>
                  Sign up
                </Link>
              </div>
            </div>
          )}

          <div className="flex-1 space-y-4" aria-live="polite">
            {messages.length === 0 ? (
              <div className="scene-3d py-4 text-center sm:py-8">
                <div className="anim-float mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border shadow-lg" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'rgba(249,115,22,0.35)', color: 'var(--accent)' }}>
                  <Sparkles className="h-7 w-7" />
                </div>

                <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium" style={{ backgroundColor: 'rgba(255,255,255,0.04)', borderColor: 'var(--border)', color: 'var(--accent-hover)' }}>
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ backgroundColor: 'var(--veg)' }} />
                  {heroCopy.eyebrow}
                </span>

                <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
                  {heroCopy.title}
                </h1>

                <div className="relative mx-auto mt-2.5 flex max-w-md items-center justify-center gap-1.5 text-sm" style={{ color: 'var(--text-muted)' }}>
                  <span>Every dish is checked against your diet, allergies, budget, and ETA.</span>
                  <button
                    type="button"
                    onClick={() => setShowAllergenInfo((v) => !v)}
                    aria-label="Allergen data disclaimer"
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full hover:opacity-80"
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                  {showAllergenInfo && (
                    <div className="anim-pop absolute top-7 z-20 w-72 rounded-xl border p-3 text-left text-xs shadow-2xl" style={{ backgroundColor: 'var(--surface-muted)', borderColor: 'rgba(249,115,22,0.35)', color: 'var(--text)' }}>
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--warn-text)' }} />
                        <span>
                          Allergen tags come from the restaurant dataset and may be incomplete. For severe allergies, confirm directly with the restaurant.
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Quick-start prompt cards (time-of-day aware) */}
                <div className="mx-auto mt-6 grid max-w-lg grid-cols-1 gap-2.5 text-left">
                  {heroCopy.prompts.map((ex) => (
                    <button
                      key={ex.text}
                      type="button"
                      onClick={() => handleSend(ex.text)}
                      className="card-3d flex min-h-[52px] items-center justify-between gap-3 px-4 py-3 text-sm font-medium"
                    >
                      <span>“{ex.text}”</span>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-hover)' }}>
                        {ex.tag}
                        <ChevronRight className="h-3 w-3" />
                      </span>
                    </button>
                  ))}
                </div>

                {/* Your usuals (re-checked against current profile & open hours) */}
                {usuals.length > 0 && (
                  <div className="mx-auto mt-6 max-w-lg text-left">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                      Your usuals · safety re-checked
                    </p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {usuals.map((u) => (
                        <DishCard
                          key={u.id}
                          dish={u}
                          adding={addingId === u.id}
                          onAdd={handleAddDish}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className={`flex flex-col gap-2.5 ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className="anim-pop max-w-[88%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow-sm"
                    style={
                      m.role === 'user'
                        ? { backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }
                        : { backgroundColor: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text)' }
                    }
                  >
                    {m.text}
                  </div>
                  {m.tools && m.tools.length > 0 && (
                    <div className="w-full max-w-[92%] space-y-1.5">
                      {m.tools.map((t) => <ToolRow key={t.id} entry={t} />)}
                    </div>
                  )}
                  {m.dishes && m.dishes.length > 0 && (
                    <div className="scene-3d grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
                      {m.dishes.map((d) => (
                        <DishCard key={d.id} dish={d} adding={addingId === d.id} onAdd={handleAddDish} />
                      ))}
                    </div>
                  )}
                  {m.orderId && (
                    <div className="w-full max-w-md">
                      <OrderCard
                        orderId={m.orderId}
                        initialTotal={m.orderTotal}
                        onStatusChange={(status, etaMin) =>
                          handleOrderStatusChange(m.orderId!, status, etaMin)
                        }
                      />
                    </div>
                  )}
                </div>
              ))
            )}

            {preview && (
              <div className="anim-pop max-w-md">
                <PreviewCard preview={preview} submitting={confirming} onConfirm={handleConfirmOrder} onCancel={() => setPreview(null)} />
              </div>
            )}

            {(sending || shuffling) && (
              <div className="anim-pop shimmer-bg rounded-2xl border p-4 text-xs font-medium" style={{ borderColor: 'rgba(249,115,22,0.35)', color: 'var(--accent-hover)' }}>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 animate-ping rounded-full" style={{ backgroundColor: 'var(--accent)' }} />
                  <span>{shuffling ? 'Spinning safe matches...' : 'Genie is checking safe options via /mcp...'}</span>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Live composable filter chips + Glass composer */}
          <div className="sticky bottom-20 space-y-2.5 lg:bottom-4">
            <div className="flex flex-wrap items-center justify-center gap-2 lg:justify-start">
              {FILTER_CHIPS.map((f) => {
                const Icon = f.icon;
                const active = activeFilters.includes(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => toggleFilter(f.id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-all active:scale-95"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--surface)',
                      borderColor: active ? 'rgba(249,115,22,0.6)' : 'var(--border)',
                      color: active ? 'var(--accent-hover)' : 'var(--text)',
                    }}
                  >
                    <Icon className="h-3.5 w-3.5" style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }} />
                    {f.label}
                    {active && <Check className="h-3 w-3" style={{ color: 'var(--veg)' }} />}
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="card-elevated flex items-center gap-2 p-2 pl-4 backdrop-blur-xl"
              style={{ backgroundColor: 'rgba(22, 18, 16, 0.92)' }}
            >
              <label htmlFor="genie-input" className="sr-only">Ask Genie to find or edit food</label>
              <input
                id="genie-input"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Order something spicy under ₹300, no peanuts..."
                className="min-h-[44px] flex-1 bg-transparent text-sm outline-none"
              />
              <button
                type="button"
                onClick={toggleVoiceInput}
                disabled={sending || shuffling}
                className="inline-flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl border transition-all active:scale-95 disabled:opacity-40"
                style={{
                  backgroundColor: listening ? 'var(--accent-soft)' : 'rgba(255,255,255,0.05)',
                  borderColor: listening ? 'rgba(249,115,22,0.7)' : 'var(--border)',
                  color: listening ? 'var(--accent)' : 'var(--text-muted)',
                }}
                aria-label={listening ? 'Stop voice input' : 'Start voice input'}
                aria-pressed={listening}
                title={voiceSupported ? (listening ? 'Listening...' : 'Speak your order') : 'Voice input unsupported in this browser'}
              >
                {listening ? <MicOff className="h-4 w-4 animate-pulse" /> : <Mic className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSpeakReplies((v) => {
                    const next = !v;
                    if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                      window.speechSynthesis.cancel();
                    }
                    return next;
                  });
                }}
                className="inline-flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl border transition-all active:scale-95"
                style={{
                  backgroundColor: speakReplies ? 'var(--accent-soft)' : 'rgba(255,255,255,0.05)',
                  borderColor: speakReplies ? 'rgba(249,115,22,0.7)' : 'var(--border)',
                  color: speakReplies ? 'var(--accent)' : 'var(--text-muted)',
                }}
                aria-label={speakReplies ? 'Mute spoken replies' : 'Read replies aloud'}
                aria-pressed={speakReplies}
                title={speakReplies ? 'Spoken replies on' : 'Spoken replies off'}
              >
                {speakReplies ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={handleSurpriseMe}
                disabled={sending || shuffling}
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-all active:scale-95 disabled:opacity-40"
                style={{ backgroundColor: 'rgba(255,255,255,0.05)', borderColor: 'var(--border)', color: 'var(--accent-hover)' }}
                title="Pick a safe dish for me"
              >
                <Dice5 className={`h-4 w-4 ${shuffling ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Surprise Me</span>
              </button>
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="inline-flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl transition-transform active:scale-95 disabled:opacity-40"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                aria-label="Send message"
              >
                <Send className="h-4 w-4" />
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

      {/* Floating mobile cart bar (hidden when empty) */}
      {itemCount > 0 && (
        <div className="anim-bar-in fixed bottom-4 left-1/2 z-30 w-[calc(100%-2rem)] max-w-md lg:hidden">
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="flex min-h-[52px] w-full items-center justify-between rounded-2xl px-5 text-sm font-bold shadow-2xl transition-transform active:scale-[0.98]"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingBag className="h-4 w-4" />
              {itemCount} {itemCount === 1 ? 'item' : 'items'} in cart
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              ₹{cart?.total ?? 0}
              <ChevronRight className="h-4 w-4" />
            </span>
          </button>
        </div>
      )}

      {/* Mobile cart bottom sheet */}
      {sheetOpen && (
        <div className="fixed inset-0 z-40 flex items-end bg-black/70 backdrop-blur-sm lg:hidden" role="dialog" aria-modal="true" aria-label="Cart drawer">
          <div className="anim-pop max-h-[85vh] w-full overflow-y-auto rounded-t-3xl p-4" style={{ backgroundColor: 'var(--bg)', borderTop: '1px solid var(--border)' }}>
            <div className="mb-3 flex justify-end">
              <button type="button" onClick={() => setSheetOpen(false)} className="inline-flex h-10 w-10 items-center justify-center rounded-full border" style={{ borderColor: 'var(--border)' }} aria-label="Close cart">
                <X className="h-4 w-4" />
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
