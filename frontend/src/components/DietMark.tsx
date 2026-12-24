'use client';

type DietClass = 'veg' | 'egg' | 'nonveg';

const CONFIG: Record<DietClass, { label: string; color: string; dot: boolean }> = {
  veg: { label: 'Veg', color: 'var(--veg)', dot: true },
  egg: { label: 'Egg', color: 'var(--egg)', dot: true },
  nonveg: { label: 'Non-veg', color: 'var(--nonveg)', dot: false },
};

export function DietMark({
  dietClass,
  showLabel = true,
}: {
  dietClass: DietClass;
  showLabel?: boolean;
}) {
  const cfg = CONFIG[dietClass];
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={cfg.label}>
      <span
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]"
        style={{ borderColor: cfg.color }}
        aria-hidden="true"
      >
        {cfg.dot ? (
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: cfg.color }}
          />
        ) : (
          <span
            className="h-0 w-0 border-x-[4px] border-b-[7px] border-x-transparent"
            style={{ borderBottomColor: cfg.color }}
          />
        )}
      </span>
      {showLabel && (
        <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
          {cfg.label}
        </span>
      )}
    </span>
  );
}
