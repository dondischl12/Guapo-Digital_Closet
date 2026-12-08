/**
 * Daily allowances for the model-backed functions.
 *
 * Anyone with an account may use the AI, within an allowance per person per
 * feature and one cap shared by everyone, so neither a friend nor a stranger
 * who signs up can drain the free Gemini quota. The counting happens in
 * Postgres (`reserve_ai_call`), so every function instance sees the same
 * numbers, and users can read their own counts but never change them.
 *
 * Days are UTC days: one boundary for everyone, whatever their time zone.
 */
import { z } from "zod";

export type QuotaFeature = "tag_item" | "style" | "fit_check";

export interface DailyLimits {
  /** Calls per person per UTC day, by feature. 0 turns a feature off. */
  readonly perPerson: Readonly<Record<QuotaFeature, number>>;
  /** Calls per UTC day across every person and feature. */
  readonly everyone: number;
}

/**
 * Generous for a person (a first afternoon of photographing a closet is about
 * 60 pieces), and well inside a free Gemini key's daily requests for everyone.
 */
export const DEFAULT_DAILY_LIMITS: DailyLimits = {
  perPerson: { tag_item: 60, style: 30, fit_check: 10 },
  everyone: 600,
};

export type Reservation =
  | { readonly ok: true; readonly day: string }
  | { readonly ok: false; readonly scope: "person" | "everyone"; readonly limit: number };

export interface Quota {
  /**
   * Counts one call against today's allowances, or says which one is used up.
   * Throws when it can't tell; the caller then refuses the call (fails closed).
   */
  reserve(userId: string, feature: QuotaFeature): Promise<Reservation>;
  /** Uncounts a reserved call that the model service failed to answer. */
  release(userId: string, feature: QuotaFeature, day: string): Promise<void>;
}

const ENV_KEYS: Readonly<Record<QuotaFeature | "everyone", string>> = {
  tag_item: "AI_DAILY_LIMIT_TAG_ITEM",
  style: "AI_DAILY_LIMIT_STYLE",
  fit_check: "AI_DAILY_LIMIT_FIT_CHECK",
  everyone: "AI_DAILY_LIMIT_EVERYONE",
};

const MAX_LIMIT = 100_000;

/**
 * Reads the optional `AI_DAILY_LIMIT_*` secrets over the defaults. A value
 * that isn't a whole number from 0 to 100,000 throws, naming the secret: a
 * typo must not quietly lift a limit.
 */
export function parseDailyLimits(env: { get(key: string): string | undefined }): DailyLimits {
  const read = (key: keyof typeof ENV_KEYS, fallback: number): number => {
    const name = ENV_KEYS[key];
    const raw = env.get(name)?.trim();
    if (raw === undefined || raw === "") return fallback;
    if (!/^\d+$/.test(raw) || Number(raw) > MAX_LIMIT) {
      throw new Error(`${name} must be a whole number from 0 to ${MAX_LIMIT}, not "${raw}".`);
    }
    return Number(raw);
  };
  const defaults = DEFAULT_DAILY_LIMITS;
  return {
    perPerson: {
      tag_item: read("tag_item", defaults.perPerson.tag_item),
      style: read("style", defaults.perPerson.style),
      fit_check: read("fit_check", defaults.perPerson.fit_check),
    },
    everyone: read("everyone", defaults.everyone),
  };
}

/** The slice of a Supabase client the quota needs, so tests can fake it. */
export type RpcCall = (
  fn: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;

const ReservationSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({
    ok: z.literal(false),
    scope: z.enum(["person", "everyone"]),
    limit: z.number().int().nonnegative(),
  }),
]);

/**
 * The real quota: `reserve_ai_call` and `release_ai_call` in Postgres, called
 * with the service role (only it may execute them). Limits are resolved on
 * each call, so a bad `AI_DAILY_LIMIT_*` is a clean refusal, not a boot crash.
 */
export function createPostgresQuota(deps: {
  readonly rpc: () => RpcCall;
  readonly limits: () => DailyLimits;
}): Quota {
  return {
    async reserve(userId, feature) {
      const limits = deps.limits();
      const { data, error } = await deps.rpc()("reserve_ai_call", {
        p_owner: userId,
        p_feature: feature,
        p_person_limit: limits.perPerson[feature],
        p_everyone_limit: limits.everyone,
      });
      if (error) throw new Error(`reserve_ai_call failed: ${error.code ?? "?"} ${error.message}`);
      const parsed = ReservationSchema.safeParse(data);
      if (!parsed.success) throw new Error("reserve_ai_call answered in an unexpected shape");
      return parsed.data;
    },
    async release(userId, feature, day) {
      const { error } = await deps.rpc()("release_ai_call", {
        p_owner: userId,
        p_feature: feature,
        p_day: day,
      });
      if (error) throw new Error(`release_ai_call failed: ${error.code ?? "?"} ${error.message}`);
    },
  };
}

/** Seconds from `now` to the next UTC midnight, when the allowances reset. At least 1. */
export function secondsUntilReset(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
}

/** "in 5 hours", "in 40 minutes", "in a minute": when the allowances reset. */
export function describeReset(seconds: number): string {
  if (seconds >= 2 * 3600) return `in ${Math.floor(seconds / 3600)} hours`;
  if (seconds >= 3600) return "in an hour";
  if (seconds >= 120) return `in ${Math.floor(seconds / 60)} minutes`;
  return "in a minute";
}
