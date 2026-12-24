'use client';

import { useEffect, useState } from 'react';
import { TopNav } from '@/components/TopNav';

const DIET_OPTIONS = [
  { value: 'veg', label: 'Vegetarian', note: 'Veg dishes only' },
  { value: 'jain', label: 'Jain', note: 'Veg and Jain-friendly dishes only' },
  { value: 'eggetarian', label: 'Eggetarian', note: 'Veg and egg dishes' },
  { value: 'nonveg', label: 'Non-veg', note: 'All dishes (respecting allergens)' },
] as const;

const ALLERGENS = [
  'peanut',
  'dairy',
  'gluten',
  'tree_nut',
  'shellfish',
  'sesame',
  'soy',
  'egg',
] as const;

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'] as const;

export default function ProfilePage() {
  const [diet, setDiet] = useState('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [city, setCity] = useState('Bengaluru');
  const [address, setAddress] = useState('');
  const [defaultBudget, setDefaultBudget] = useState(500);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/profile')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { profile?: { diet: string; allergens: string[]; city: string; address: string; defaultBudget: number } } | null) => {
        if (!data?.profile) return;
        setDiet(data.profile.diet);
        setAllergens(data.profile.allergens);
        setCity(data.profile.city);
        setAddress(data.profile.address);
        setDefaultBudget(data.profile.defaultBudget);
      })
      .catch(() => {});
  }, []);

  function toggleAllergen(name: string) {
    setAllergens((prev) =>
      prev.includes(name) ? prev.filter((a) => a !== name) : [...prev, name],
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const res = await fetch('/api/profile', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          diet,
          allergens,
          city,
          address,
          defaultBudget: Number(defaultBudget),
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? 'Could not save profile. Sign in first.');
        return;
      }
      setStatus('Profile saved. Any older order confirmations were reset for safety.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">
        <form onSubmit={handleSave} className="card-elevated space-y-6 p-6">
          <div>
            <h1 className="text-xl font-bold">Dietary & delivery profile</h1>
            <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
              Enforced on every search, cart update, and order. Genie cannot loosen these rules in chat.
            </p>
          </div>

          {error && (
            <div className="rounded-lg border p-3 text-xs" style={{ backgroundColor: 'var(--danger-bg)', borderColor: 'var(--danger-border)', color: 'var(--danger-text)' }}>
              {error}
            </div>
          )}
          {status && (
            <div className="rounded-lg border p-3 text-xs" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent)', color: 'var(--accent)' }}>
              {status}
            </div>
          )}

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">Diet</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DIET_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className="flex min-h-[48px] cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm"
                  style={{
                    borderColor: diet === opt.value ? 'var(--accent)' : 'var(--border)',
                    backgroundColor: diet === opt.value ? 'var(--accent-soft)' : 'var(--bg)',
                  }}
                >
                  <input
                    type="radio"
                    name="diet"
                    value={opt.value}
                    checked={diet === opt.value}
                    onChange={() => setDiet(opt.value)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block font-semibold">{opt.label}</span>
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {opt.note}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">Allergens to block</legend>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS.map((a) => {
                const active = allergens.includes(a);
                return (
                  <label
                    key={a}
                    className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-full border px-3.5 text-xs font-medium capitalize"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg)',
                      color: active ? 'var(--accent)' : 'var(--text)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={() => toggleAllergen(a)}
                    />
                    {a.replace('_', ' ')}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="city" className="block text-sm font-semibold">
                City
              </label>
              <select
                id="city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border px-3 text-sm"
                style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="budget" className="block text-sm font-semibold">
                Default budget (₹)
              </label>
              <input
                id="budget"
                type="number"
                min={50}
                max={100000}
                value={defaultBudget}
                onChange={(e) => setDefaultBudget(Number(e.target.value))}
                className="min-h-[44px] w-full rounded-lg border px-3 text-sm tabular-nums"
                style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="address" className="block text-sm font-semibold">
              Delivery address
            </label>
            <input
              id="address"
              type="text"
              required
              minLength={5}
              maxLength={200}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="12 MG Road, Indiranagar"
              className="min-h-[44px] w-full rounded-lg border px-3 text-sm"
              style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)' }}
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] w-full rounded-full text-sm font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            {saving ? 'Saving...' : 'Save profile'}
          </button>
        </form>
      </main>
    </div>
  );
}
