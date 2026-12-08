import { describe, expect, it } from "vitest";
import { fittedSize, toBase64 } from "./photos";

describe("photos", () => {
  it("fits the long side and never upscales", () => {
    expect(fittedSize(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fittedSize(3024, 4032, 768)).toEqual({ width: 576, height: 768 });
    expect(fittedSize(400, 300, 1600)).toEqual({ width: 400, height: 300 });
  });

  it("base64-encodes large blobs in chunks, without a data: prefix", async () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
    const encoded = await toBase64(new Blob([bytes]));
    expect(encoded).toBe(Buffer.from(bytes).toString("base64"));
    expect(encoded.startsWith("data:")).toBe(false);
  });
});
