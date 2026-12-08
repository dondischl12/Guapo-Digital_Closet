/** An in-memory Quota for handler tests and smoke runs: same rules as reserve_ai_call. */
import type { DailyLimits, Quota, QuotaFeature, Reservation } from "../quota.ts";

const UNLIMITED: DailyLimits = {
  perPerson: { tag_item: 1_000, style: 1_000, fit_check: 1_000 },
  everyone: 1_000,
};

export class MemoryQuota implements Quota {
  /** "user|feature" → calls counted today. */
  readonly used = new Map<string, number>();
  readonly released: { userId: string; feature: QuotaFeature; day: string }[] = [];
  /** When set, reserve throws this (the database is unreachable). */
  failWith?: Error;

  constructor(readonly limits: DailyLimits = UNLIMITED, readonly day = "2026-12-08") {}

  reserve(userId: string, feature: QuotaFeature): Promise<Reservation> {
    if (this.failWith) return Promise.reject(this.failWith);
    // The person's allowance first, then everyone's, as reserve_ai_call checks them.
    const key = `${userId}|${feature}`;
    const mine = this.used.get(key) ?? 0;
    const limit = this.limits.perPerson[feature];
    if (mine >= limit) return Promise.resolve({ ok: false, scope: "person", limit });
    const total = [...this.used.values()].reduce((sum, n) => sum + n, 0);
    if (total >= this.limits.everyone) {
      return Promise.resolve({ ok: false, scope: "everyone", limit: this.limits.everyone });
    }
    this.used.set(key, mine + 1);
    return Promise.resolve({ ok: true, day: this.day });
  }

  release(userId: string, feature: QuotaFeature, day: string): Promise<void> {
    const key = `${userId}|${feature}`;
    this.used.set(key, Math.max(0, (this.used.get(key) ?? 0) - 1));
    this.released.push({ userId, feature, day });
    return Promise.resolve();
  }

  count(userId: string, feature: QuotaFeature): number {
    return this.used.get(`${userId}|${feature}`) ?? 0;
  }
}
