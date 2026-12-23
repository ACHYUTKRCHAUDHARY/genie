'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck, Users } from 'lucide-react';
import { TopNav } from '@/components/TopNav';

export default function GroupLauncherPage() {
  const router = useRouter();
  const [strictSafety, setStrictSafety] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    setCreating(true);
    setError(null);
    try {
      const res = await fetch('/api/group', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ strict_safety: strictSafety }),
      });
      const data = (await res.json()) as {
        share_url?: string;
        error?: { message?: string };
      };
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      if (!res.ok || !data.share_url) {
        setError(data.error?.message ?? 'Could not create group order link.');
        return;
      }
      router.push(data.share_url);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="ambient-glow flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto flex w-full max-w-lg flex-1 items-center px-4 py-10">
        <div className="card-elevated w-full space-y-5 p-6">
          <div className="flex items-center gap-3">
            <span
              className="flex h-11 w-11 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Users className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-xl font-bold">Start a group order</h1>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Share one link so everyone can add safe dishes from the same restaurant.
              </p>
            </div>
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

          <label
            className="flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-sm"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg)' }}
          >
            <input
              type="checkbox"
              checked={strictSafety}
              onChange={(e) => setStrictSafety(e.target.checked)}
              className="mt-1 h-4 w-4 accent-orange-500"
            />
            <span>
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="h-4 w-4" style={{ color: 'var(--veg)' }} />
                Strict group safety (recommended)
              </span>
              <span className="mt-0.5 block text-xs" style={{ color: 'var(--text-muted)' }}>
                Enforces the union of every participant’s allergens and the strictest diet across all items.
              </span>
            </span>
          </label>

          <button
            type="button"
            disabled={creating}
            onClick={handleCreate}
            className="min-h-[44px] w-full rounded-full text-sm font-bold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            {creating ? 'Creating group link...' : 'Create shareable group link'}
          </button>
        </div>
      </main>
    </div>
  );
}
