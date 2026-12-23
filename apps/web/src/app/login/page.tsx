'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { TopNav } from '@/components/TopNav';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(data?.error?.message ?? 'Invalid email or password.');
        return;
      }
      router.push('/');
      router.refresh();
    } catch {
      setError('Invalid email or password.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav showLogout={false} />
      <main className="mx-auto flex w-full max-w-md flex-1 items-center px-4 py-10">
        <form onSubmit={handleSubmit} className="card-elevated w-full space-y-4 p-6">
          <div>
            <h1 className="text-xl font-bold">Log in to Twiggy Genie</h1>
            <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
              Sign in to access your diet profile, cart, and order history.
            </p>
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

          <div className="space-y-1.5">
            <label htmlFor="email" className="block text-sm font-medium">
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border px-3 text-sm"
              style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="block text-sm font-medium">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={8}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="min-h-[44px] w-full rounded-lg border px-3 text-sm"
              style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] w-full rounded-full text-sm font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            {loading ? 'Signing in...' : 'Log in'}
          </button>

          <p className="text-center text-xs" style={{ color: 'var(--text-muted)' }}>
            New here?{' '}
            <Link href="/signup" className="font-semibold" style={{ color: 'var(--accent)' }}>
              Create an account
            </Link>
          </p>
        </form>
      </main>
    </div>
  );
}
