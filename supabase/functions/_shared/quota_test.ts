import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import {
  createPostgresQuota,
  DEFAULT_DAILY_LIMITS,
  describeReset,
  parseDailyLimits,
  type RpcCall,
  secondsUntilReset,
} from "./quota.ts";

const env = (values: Record<string, string>) => ({ get: (key: string) => values[key] });

Deno.test("limits default when unset, and read whole numbers from the secrets", () => {
  assertEquals(parseDailyLimits(env({})), DEFAULT_DAILY_LIMITS);
  assertEquals(
    parseDailyLimits(env({ AI_DAILY_LIMIT_STYLE: " 12 ", AI_DAILY_LIMIT_EVERYONE: "0" })),
    { perPerson: { ...DEFAULT_DAILY_LIMITS.perPerson, style: 12 }, everyone: 0 },
  );
  assertEquals(parseDailyLimits(env({ AI_DAILY_LIMIT_FIT_CHECK: "" })), DEFAULT_DAILY_LIMITS);
});

Deno.test("a limit that isn't a whole number throws, naming the secret", () => {
  for (const bad of ["-1", "1.5", "ten", "100001", "1e3"]) {
    assertThrows(
      () => parseDailyLimits(env({ AI_DAILY_LIMIT_TAG_ITEM: bad })),
      Error,
      "AI_DAILY_LIMIT_TAG_ITEM must be a whole number",
    );
  }
});

Deno.test("the allowances reset at the next UTC midnight", () => {
  assertEquals(secondsUntilReset(new Date("2026-12-08T19:00:00Z")), 5 * 3600);
  assertEquals(secondsUntilReset(new Date("2026-12-31T23:59:59.500Z")), 1);
  assertEquals(secondsUntilReset(new Date("2026-12-08T00:00:00Z")), 24 * 3600);

  assertEquals(describeReset(5 * 3600), "in 5 hours");
  assertEquals(describeReset(2 * 3600), "in 2 hours");
  assertEquals(describeReset(90 * 60), "in an hour");
  assertEquals(describeReset(40 * 60), "in 40 minutes");
  assertEquals(describeReset(119), "in a minute");
});

function recordingRpc(answer: { data: unknown; error: { message: string; code?: string } | null }) {
  const calls: [string, Record<string, unknown>][] = [];
  const rpc: RpcCall = (fn, args) => {
    calls.push([fn, args]);
    return Promise.resolve(answer);
  };
  return { rpc, calls };
}

Deno.test("reserve sends the feature's limits and reads the answer", async () => {
  const { rpc, calls } = recordingRpc({ data: { ok: true, day: "2026-12-08" }, error: null });
  const quota = createPostgresQuota({ rpc: () => rpc, limits: () => DEFAULT_DAILY_LIMITS });

  assertEquals(await quota.reserve("u1", "style"), { ok: true, day: "2026-12-08" });
  assertEquals(calls, [[
    "reserve_ai_call",
    { p_owner: "u1", p_feature: "style", p_person_limit: 30, p_everyone_limit: 600 },
  ]]);

  const refused = recordingRpc({ data: { ok: false, scope: "person", limit: 30 }, error: null });
  const full = createPostgresQuota({ rpc: () => refused.rpc, limits: () => DEFAULT_DAILY_LIMITS });
  assertEquals(await full.reserve("u1", "style"), { ok: false, scope: "person", limit: 30 });
});

Deno.test("reserve throws on a database error or an answer it doesn't understand", async () => {
  const failing = recordingRpc({
    data: null,
    error: { message: "permission denied", code: "42501" },
  });
  const broken = recordingRpc({ data: { ok: "yes" }, error: null });
  for (const { rpc } of [failing, broken]) {
    const quota = createPostgresQuota({ rpc: () => rpc, limits: () => DEFAULT_DAILY_LIMITS });
    await assertRejects(() => quota.reserve("u1", "tag_item"));
  }

  const badLimits = createPostgresQuota({
    rpc: () => failing.rpc,
    limits: () => parseDailyLimits(env({ AI_DAILY_LIMIT_STYLE: "lots" })),
  });
  await assertRejects(() => badLimits.reserve("u1", "style"), Error, "AI_DAILY_LIMIT_STYLE");
});

Deno.test("release hands back the reserved day's call", async () => {
  const { rpc, calls } = recordingRpc({ data: null, error: null });
  const quota = createPostgresQuota({ rpc: () => rpc, limits: () => DEFAULT_DAILY_LIMITS });
  await quota.release("u1", "fit_check", "2026-12-08");
  assertEquals(calls, [[
    "release_ai_call",
    { p_owner: "u1", p_feature: "fit_check", p_day: "2026-12-08" },
  ]]);
});
