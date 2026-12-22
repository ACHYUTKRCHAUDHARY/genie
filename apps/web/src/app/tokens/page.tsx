'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Trash2 } from 'lucide-react';
import { TopNav } from '@/components/TopNav';

interface TokenItem {
  tokenHash: string;
  label: string | null;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
}

export default function TokensPage() {
  const [tokens, setTokens] = useState<TokenItem[]>([]);
  const [label, setLabel] = useState('');
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    const res = await fetch('/api/tokens');
    if (res.ok) {
      const data = (await res.json()) as { tokens: TokenItem[] };
      setTokens(data.tokens);
    } else if (res.status === 401) {
      setError('Sign in to manage MCP bearer tokens.');
    }
  }, []);

  useEffect(() => {
    loadTokens();
  }, [loadTokens]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch('/api/tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(label.trim() ? { label: label.trim() } : {}),
    });
    if (!res.ok) {
      setError('Could not create token. Sign in first.');
      return;
    }
    const json = (await res.json()) as { token: string };
    setNewToken(json.token);
    setLabel('');
    setCopied(false);
    await loadTokens();
  }

  async function handleRevoke(hash: string) {
    await fetch(`/api/tokens/${encodeURIComponent(hash)}`, { method: 'DELETE' });
    await loadTokens();
  }

  async function handleCopy() {
    if (!newToken) return;
    await navigator.clipboard.writeText(newToken);
    setCopied(true);
  }

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-6">
        <div className="card-elevated space-y-4 p-6">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-bold">
              <KeyRound className="h-5 w-5" style={{ color: 'var(--accent)' }} />
              MCP Bearer Tokens
            </h1>
            <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
              Connect Claude Desktop, Cursor, or MCP Inspector to <code>/mcp</code>. Tokens are shown once and stored hashed.
            </p>
          </div>

          {error && (
            <div className="rounded-lg border p-3 text-xs" style={{ backgroundColor: 'var(--danger-bg)', borderColor: 'var(--danger-border)', color: 'var(--danger-text)' }}>
              {error}
            </div>
          )}

          <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="tok-label" className="sr-only">
              Token label
            </label>
            <input
              id="tok-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Claude Desktop"
              maxLength={80}
              className="min-h-[44px] flex-1 rounded-lg border px-3 text-sm"
              style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
            />
            <button
              type="submit"
              className="min-h-[44px] rounded-full px-5 text-sm font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
            >
              Create token
            </button>
          </form>

          {newToken && (
            <div className="space-y-2 rounded-xl border p-4" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)' }}>
              <p className="text-xs font-semibold" style={{ color: 'var(--accent)' }}>
                Copy this token now — it will not be shown again:
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 overflow-x-auto rounded bg-black/10 px-2.5 py-2 text-xs">
                  {newToken}
                </code>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-full px-3 text-xs font-semibold"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="card-elevated space-y-3 p-6">
          <h2 className="text-sm font-bold">Active & past tokens</h2>
          {tokens.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              No tokens yet.
            </p>
          ) : (
            <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {tokens.map((t) => (
                <li key={t.tokenHash} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <p className="font-medium">{t.label ?? 'API token'}</p>
                    <p className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      Expires {new Date(t.expiresAt).toLocaleDateString()}
                      {t.revokedAt ? ' · Revoked' : ''}
                    </p>
                  </div>
                  {!t.revokedAt && (
                    <button
                      type="button"
                      onClick={() => handleRevoke(t.tokenHash)}
                      className="inline-flex min-h-[38px] items-center gap-1 rounded-full border px-3 text-xs font-medium"
                      style={{ borderColor: 'var(--danger-border)', color: 'var(--danger-text)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
    </div>
  );
}
