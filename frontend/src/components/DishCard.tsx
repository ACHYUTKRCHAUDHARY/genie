'use client';

import { Clock, Flame, Plus, Star, UtensilsCrossed } from 'lucide-react';
import { DietMark } from './DietMark';

export interface DishCardItem {
  id: string;
  name: string;
  restaurantName: string;
  price: number;
  etaMin: number;
  dietClass: 'veg' | 'egg' | 'nonveg';
  jainFriendly?: boolean;
  spiceLevel?: number;
  rating?: number | null;
}

const BAND_STYLES: Record<DishCardItem['dietClass'], { bg: string; iconColor: string }> = {
  veg: {
    bg: 'linear-gradient(135deg, color-mix(in srgb, var(--veg) 14%, var(--surface)) 0%, color-mix(in srgb, var(--accent) 8%, var(--surface-muted)) 100%)',
    iconColor: 'var(--veg)',
  },
  egg: {
    bg: 'linear-gradient(135deg, color-mix(in srgb, var(--egg) 16%, var(--surface)) 0%, color-mix(in srgb, var(--accent) 10%, var(--surface-muted)) 100%)',
    iconColor: 'var(--egg)',
  },
  nonveg: {
    bg: 'linear-gradient(135deg, color-mix(in srgb, var(--nonveg) 14%, var(--surface)) 0%, color-mix(in srgb, var(--accent) 10%, var(--surface-muted)) 100%)',
    iconColor: 'var(--nonveg)',
  },
};

export function DishCard({
  dish,
  onAdd,
  adding = false,
}: {
  dish: DishCardItem;
  onAdd?: (dishId: string) => void;
  adding?: boolean;
}) {
  const band = BAND_STYLES[dish.dietClass];

  return (
    <article className="card-3d flex flex-col overflow-hidden">
      {/* Warm category header band (zero external broken images) */}
      <div
        className="flex items-center justify-between px-3.5 py-2.5"
        style={{ background: band.bg, borderBottom: '1px solid var(--border)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <DietMark dietClass={dish.dietClass} />
          {dish.jainFriendly && (
            <span
              className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
              style={{ backgroundColor: 'var(--surface)', color: 'var(--accent)', border: '1px solid var(--border)' }}
            >
              Jain
            </span>
          )}
          {typeof dish.spiceLevel === 'number' && dish.spiceLevel >= 3 && (
            <span
              className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
              style={{ backgroundColor: 'var(--surface)', color: 'var(--nonveg)', border: '1px solid var(--border)' }}
            >
              <Flame className="h-3 w-3" aria-hidden="true" />
              Spicy
            </span>
          )}
        </div>

        <span className="inline-flex items-center gap-1.5">
          {typeof dish.rating === 'number' && (
            <span
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums"
              style={{ backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)' }}
            >
              <Star className="h-3 w-3 fill-current" style={{ color: 'var(--accent)' }} />
              {dish.rating.toFixed(1)}
            </span>
          )}
          <UtensilsCrossed className="h-3.5 w-3.5 opacity-60" style={{ color: band.iconColor }} aria-hidden="true" />
        </span>
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
        <div className="space-y-1">
          <h4 className="text-[15px] font-bold leading-snug tracking-tight">{dish.name}</h4>
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
            {dish.restaurantName}
          </p>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2.5 tabular-nums">
            <span className="text-[17px] font-bold tracking-tight">₹{dish.price}</span>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text-muted)' }}
            >
              <Clock className="h-3 w-3" aria-hidden="true" />
              {dish.etaMin} min
            </span>
          </div>

          {onAdd && (
            <button
              type="button"
              disabled={adding}
              onClick={() => onAdd(dish.id)}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-full px-4 text-xs font-bold shadow-sm transition-transform active:scale-95 disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {adding ? 'Adding...' : 'Add'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
