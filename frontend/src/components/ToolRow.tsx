'use client';

import { useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';

export interface ToolTraceEntry {
  id: string;
  tool: string;
  label: string;
  state: 'running' | 'done' | 'failed';
  durationMs?: number;
  args?: Record<string, unknown>;
  resultSummary?: string;
}

export function ToolRow({ entry }: { entry: ToolTraceEntry }) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="rounded-lg border text-xs"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface-muted)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[40px] w-full items-center justify-between gap-2 px-3 py-2 text-left"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2 font-medium">
          {entry.state === 'running' && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--accent)' }} />
          )}
          {entry.state === 'done' && (
            <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--veg)' }} />
          )}
          {entry.state === 'failed' && (
            <AlertCircle className="h-3.5 w-3.5" style={{ color: 'var(--nonveg)' }} />
          )}
          <span>{entry.label}</span>
        </span>

        <span className="flex items-center gap-1.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>
          {entry.durationMs !== undefined && <span>{entry.durationMs}ms</span>}
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>

      {open && (
        <div
          className="space-y-2 border-t px-3 py-2 font-mono text-[11px]"
          style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
        >
          {entry.args && (
            <div>
              <div className="mb-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide">
                Arguments
              </div>
              <pre className="overflow-x-auto whitespace-pre-wrap break-all">
                {JSON.stringify(entry.args, null, 2)}
              </pre>
            </div>
          )}
          {entry.resultSummary && (
            <div>
              <div className="mb-0.5 font-sans text-[10px] font-semibold uppercase tracking-wide">
                Result
              </div>
              <p className="font-sans text-xs" style={{ color: 'var(--text)' }}>
                {entry.resultSummary}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
