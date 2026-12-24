'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Clock, MapPin, ShieldCheck } from 'lucide-react';

export interface PreviewCardData {
  confirmationId: string;
  expiresAt: string;
  items: Array<{ dishId: string; name: string; unitPrice: number; quantity: number }>;
  total: number;
  etaMin: number;
  address: string;
  warnings: string[];
  needsHighValueAck: boolean;
  highValuePrompted: boolean;
}

export function PreviewCard({
  preview,
  submitting,
  onConfirm,
  onCancel,
}: {
  preview: PreviewCardData;
  submitting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.floor((new Date(preview.expiresAt).getTime() - Date.now()) / 1000)),
  );

  useEffect(() => {
    const id = setInterval(() => {
      setSecondsLeft(
        Math.max(0, Math.floor((new Date(preview.expiresAt).getTime() - Date.now()) / 1000)),
      );
    }, 1000);
    return () => clearInterval(id);
  }, [preview.expiresAt]);

  const expired = secondsLeft <= 0;
  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');

  return (
    <section
      className="card-elevated space-y-3 border-2 p-4"
      style={{ borderColor: 'var(--accent)' }}
      aria-label="Order confirmation preview"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <ShieldCheck className="h-4 w-4" style={{ color: 'var(--accent)' }} />
          {preview.needsHighValueAck && preview.highValuePrompted
            ? 'Confirm high-value order'
            : 'Confirm your order'}
        </h3>
        <span
          className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums"
          style={{
            backgroundColor: expired ? 'var(--danger-bg)' : 'var(--accent-soft)',
            color: expired ? 'var(--danger-text)' : 'var(--accent)',
          }}
        >
          {expired ? 'Expired' : `${mins}:${secs}`}
        </span>
      </div>

      <ul className="space-y-1 text-sm">
        {preview.items.map((item) => (
          <li key={item.dishId} className="flex justify-between gap-2 tabular-nums">
            <span>
              {item.quantity}× {item.name}
            </span>
            <span className="font-medium">₹{item.unitPrice * item.quantity}</span>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs" style={{ color: 'var(--text-muted)' }}>
        <span className="inline-flex items-center gap-1 tabular-nums">
          <Clock className="h-3.5 w-3.5" />
          ETA {preview.etaMin} min
        </span>
        <span className="inline-flex items-center gap-1">
          <MapPin className="h-3.5 w-3.5" />
          {preview.address}
        </span>
      </div>

      {preview.warnings.map((w, i) => (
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

      <div className="flex items-center justify-between border-t pt-2.5 text-sm font-bold tabular-nums" style={{ borderColor: 'var(--border)' }}>
        <span>Total to pay</span>
        <span>₹{preview.total}</span>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="min-h-[44px] flex-1 rounded-full border text-sm font-semibold disabled:opacity-50"
          style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={submitting || expired}
          className="min-h-[44px] flex-[2] rounded-full text-sm font-semibold transition-opacity disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
        >
          {submitting
            ? 'Placing...'
            : preview.needsHighValueAck && preview.highValuePrompted
              ? `Yes, place ₹${preview.total} order`
              : `Confirm · ₹${preview.total}`}
        </button>
      </div>
    </section>
  );
}
