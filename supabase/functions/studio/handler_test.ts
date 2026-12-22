import { assert, assertEquals } from "@std/assert";
import { encodeBase64 } from "@std/encoding/base64";
import { silentLogger } from "../_shared/log.ts";
import { MemoryQuota } from "../_shared/testing/quota.ts";
import { createStudioHandler, studioModel } from "./handler.ts";

function request(side = 504) {
  const bytes = new Uint8Array(100);
  bytes.set([255, 216, 255, 192, 0, 11, 8, side >> 8, side & 255, 0, 128, 1, 1, 17, 0, 255, 217]);
  return new Request("http://localhost/studio", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ image: { mime_type: "image/jpeg", data: encodeBase64(bytes) } }),
  });
}
const user = { id: "test" };
Deno.test("studio sends a single reference at the smallest square tile and enforces shared quota", async () => {
  let calls = 0;
  const quota = new MemoryQuota({
    perPerson: { tag_item: 1, fit_check: 0, style: 0 },
    everyone: 1,
  });
  const model = studioModel("1".repeat(32), "test", (_url, init) => {
    calls++;
    const form = init?.body;
    assert(form instanceof FormData);
    assertEquals(form.get("width"), "512");
    assertEquals(form.get("height"), "512");
    assert(form.get("input_image_0") instanceof Blob);
    return Promise.resolve(Response.json({ result: { image: "/9j/AAAA" } }));
  });
  const run = createStudioHandler({ log: silentLogger, quota, model: () => model });
  const invalid = await run(request(512), user);
  assert(invalid.status >= 400);
  assertEquals(calls, 0);
  const ok = await run(request(), user);
  assertEquals(ok.status, 200);
  assertEquals((await ok.json()).image, "/9j/AAAA");
  assertEquals((await run(request(), user)).status, 429);
  assertEquals(calls, 1);
});
Deno.test("studio fails closed without credentials and never retries an outage", async () => {
  const quota = new MemoryQuota();
  const deps = { log: silentLogger, quota };
  const disabled = createStudioHandler({ ...deps, model: () => studioModel() });
  assertEquals((await disabled(request(), user)).status, 500);
  let calls = 0;
  const failing = studioModel("1".repeat(32), "test", () => {
    calls++;
    return Promise.resolve(new Response(null, { status: 503 }));
  });
  const run = createStudioHandler({ ...deps, model: () => failing });
  assertEquals((await run(request(), user)).status, 503);
  assertEquals(calls, 1);
  assertEquals(quota.count(user.id, "tag_item"), 0);
});
