export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

interface Bucket {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxEntries = 10_000,
  ) {}

  private prune(cutoff: number): void {
    for (const [k, b] of this.buckets) {
      if (b.timestamps.every((ts) => ts <= cutoff)) {
        this.buckets.delete(k);
      }
    }
    while (this.buckets.size > this.maxEntries) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
  }

  check(key: string, nowMs = Date.now()): RateLimitResult {
    const cutoff = nowMs - this.windowMs;
    if (this.buckets.size > this.maxEntries) {
      this.prune(cutoff);
    }
    const bucket = this.buckets.get(key) ?? { timestamps: [] };
    const recent = bucket.timestamps.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0] ?? nowMs;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      bucket.timestamps = recent;
      this.buckets.set(key, bucket);
      return { allowed: false, retryAfterSec };
    }

    recent.push(nowMs);
    bucket.timestamps = recent;
    this.buckets.set(key, bucket);
    return { allowed: true, retryAfterSec: 0 };
  }

  reset(): void {
    this.buckets.clear();
  }
}
