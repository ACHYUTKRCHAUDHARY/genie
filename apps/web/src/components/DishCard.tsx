'use client';

import { Clock, Flame, Plus, Star } from 'lucide-react';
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

export function DishCard({
  dish,
  onAdd,
  adding = false,
}: {
  dish: DishCardItem;
  onAdd?: (dishId: string) => void;
  adding?: boolean;
}) {
  return (
    <article className="card-3d flex flex-col justify-between gap-3 p-3.5">
      <div className="space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <DietMark dietClass={dish.dietClass} />
            {dish.jainFriendly && (
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                Jain
              </span>
            )}
          </div>
          {typeof dish.rating === 'number' && (
            <span
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
              style={{ backgroundColor: 'var(--surface-muted)', color: 'var(--text)' }}
            >
              <Star className="h-3 w-3 fill-current" style={{ color: 'var(--accent)' }} />
              {dish.rating.toFixed(1)}
            </span>
          )}
        </div>

        <h4 className="text-[15px] font-semibold leading-snug">{dish.name}</h4>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {dish.restaurantName}
        </p>
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-3 text-xs tabular-nums">
          <span className="text-[15px] font-bold">₹{dish.price}</span>
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {dish.etaMin} min
          </span>
          {typeof dish.spiceLevel === 'number' && dish.spiceLevel >= 3 && (
            <span className="inline-flex items-center gap-0.5" style={{ color: 'var(--nonveg)' }}>
              <Flame className="h-3.5 w-3.5" aria-hidden="true" />
              Spicy
            </span>
          )}
        </div>

        {onAdd && (
          <button
            type="button"
            disabled={adding}
            onClick={() => onAdd(dish.id)}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-full px-3.5 text-xs font-semibold transition-opacity disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {adding ? 'Adding...' : 'Add'}
          </button>
        )}
      </div>
    </article>
  );
}
