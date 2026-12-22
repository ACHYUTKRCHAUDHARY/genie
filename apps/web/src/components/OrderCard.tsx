'use client';

import { useEffect, useState } from 'react';
import { Check, Clock, XCircle } from 'lucide-react';

const STEPS = [
  { key: 'PLACED', label: 'Placed' },
  { key: 'ACCEPTED', label: 'Accepted' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'OUT_FOR_DELIVERY', label: 'On the way' },
  { key: 'DELIVERED', label: 'Delivered' },
] as const;

interface OrderStatusData {
  order_id: string;
  status: string;
  eta_min: number;
  can_cancel: boolean;
  total?: number;
}

export function OrderCard({
  orderId,
  initialTotal,
}: {
  orderId: string;
  initialTotal?: number;
}) {
  const [data, setData] = useState<OrderStatusData>({
    order_id: orderId,
    status: 'PLACED',
    eta_min: 0,
    can_cancel: true,
    total: initialTotal,
  });
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      source = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/events`);
      source.addEventListener('status', (evt) => {
        try {
          const parsed = JSON.parse((evt as MessageEvent).data) as OrderStatusData;
          setData((prev) => ({ ...prev, ...parsed }));
          if (parsed.status === 'DELIVERED' || parsed.status === 'CANCELLED') {
            source?.close();
          }
        } catch {
          // ignore malformed event
        }
      });
      source.onerror = () => {
        source?.close();
        if (!closed) {
          retryTimer = setTimeout(connect, 3000);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      source?.close();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [orderId]);

  async function handleCancel() {
    setCancelling(true);
    try {
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST',
      });
      if (res.ok) {
        const json = (await res.json()) as { status: string };
        setData((prev) => ({ ...prev, status: json.status, can_cancel: false, eta_min: 0 }));
      }
    } finally {
      setCancelling(false);
    }
  }

  const cancelled = data.status === 'CANCELLED';
  const currentIdx = STEPS.findIndex((s) => s.key === data.status);

  return (
    <section className="card-elevated space-y-4 p-4" aria-label={`Order ${orderId} status`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            Order ID: <span className="font-mono">{data.order_id.slice(0, 12)}</span>
          </p>
          <h3 className="text-base font-bold">
            {cancelled ? 'Order cancelled' : STEPS[Math.max(0, currentIdx)]?.label ?? data.status}
          </h3>
        </div>
        {typeof data.total === 'number' && (
          <span className="text-sm font-bold tabular-nums">₹{data.total}</span>
        )}
      </div>

      {cancelled ? (
        <div
          className="flex items-center gap-2 rounded-lg border p-3 text-sm"
          style={{
            backgroundColor: 'var(--danger-bg)',
            borderColor: 'var(--danger-border)',
            color: 'var(--danger-text)',
          }}
        >
          <XCircle className="h-4 w-4 shrink-0" />
          <span>This order was cancelled.</span>
        </div>
      ) : (
        <ol className="flex items-center justify-between gap-1" aria-label="Order progress">
          {STEPS.map((step, i) => {
            const done = i <= currentIdx;
            return (
              <li key={step.key} className="flex flex-1 flex-col items-center gap-1.5 text-center">
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold transition-colors"
                  style={{
                    backgroundColor: done ? 'var(--accent)' : 'var(--surface-muted)',
                    color: done ? 'var(--accent-text)' : 'var(--text-muted)',
                  }}
                >
                  {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                </span>
                <span
                  className="text-[10px] font-medium leading-tight"
                  style={{ color: done ? 'var(--text)' : 'var(--text-muted)' }}
                >
                  {step.label}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex items-center justify-between pt-1">
        {!cancelled && data.status !== 'DELIVERED' ? (
          <span className="inline-flex items-center gap-1.5 text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
            <Clock className="h-3.5 w-3.5" />
            ETA {data.eta_min} min remaining
          </span>
        ) : (
          <span />
        )}

        {data.can_cancel && !cancelled && (
          <button
            type="button"
            disabled={cancelling}
            onClick={handleCancel}
            className="min-h-[38px] rounded-full border px-4 text-xs font-semibold disabled:opacity-50"
            style={{ borderColor: 'var(--danger-border)', color: 'var(--danger-text)' }}
          >
            {cancelling ? 'Cancelling...' : 'Cancel order'}
          </button>
        )}
      </div>
    </section>
  );
}
