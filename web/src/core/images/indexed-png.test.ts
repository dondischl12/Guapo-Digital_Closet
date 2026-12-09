import { describe, expect, it } from "vitest";
import { reduceToIndexedColors, type IndexedImage } from "./indexed-colors";
import { crc32, encodeIndexedPng } from "./indexed-png";

// Mirrors the Indexed PNG suite in GuapoCoreTests/IndexedColorsTests.swift.
// Node has no image decoder, so the test reads the file the way a decoder
// would: chunk by chunk, checking every CRC, and inflating the pixels.

interface Chunk {
  readonly type: string;
  readonly body: Uint8Array;
}

function chunks(png: Uint8Array): Chunk[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const found: Chunk[] = [];
  let offset = 8;
  while (offset < png.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
    const body = png.subarray(offset + 8, offset + 8 + length);
    expect(view.getUint32(offset + 8 + length), `${type}'s CRC`).toBe(
      crc32(png.subarray(offset + 4, offset + 8 + length)),
    );
    found.push({ type, body });
    offset += 12 + length;
  }
  expect(offset).toBe(png.length);
  return found;
}

async function inflated(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A scattered scene with gaps, as the Swift test draws it. */
function scattered(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    if (pixel % 7 === 0) continue;
    rgba.set([pixel % 200, 255 - (pixel % 90), 77, 255], pixel * 4);
  }
  return rgba;
}

/** Reads back what a decoder would: size, palette, transparency and indices. */
async function decoded(png: Uint8Array) {
  const all = chunks(png);
  const body = (type: string) => all.find((each) => each.type === type)?.body;
  const header = body("IHDR") ?? new Uint8Array(0);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  const data = all.filter((each) => each.type === "IDAT").flatMap((each) => [...each.body]);
  const scanlines = await inflated(new Uint8Array(data));
  expect(scanlines.length).toBe((width + 1) * height);
  const indices = new Uint8Array(width * height);
  for (let row = 0; row < height; row += 1) {
    // Filter type 0 on every row: the bytes are the indices as they are.
    expect(scanlines[row * (width + 1)]).toBe(0);
    indices.set(scanlines.subarray(row * (width + 1) + 1, (row + 1) * (width + 1)), row * width);
  }
  return {
    types: all.map((each) => each.type),
    width,
    height,
    format: [...header.subarray(8)],
    colours: [...(body("PLTE") ?? [])],
    alphas: body("tRNS") ? [...(body("tRNS") ?? [])] : null,
    indices,
  };
}

describe("Indexed PNG", () => {
  it("has checksums that match their specs", () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    expect(crc32(bytes("IEND"))).toBe(0xae426082);
    expect(crc32(bytes("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it("opens as an ordinary PNG with the same pixels", async () => {
    const [width, height] = [37, 23];
    const image = reduceToIndexedColors(scattered(width, height), width, height);
    const png = await encodeIndexedPng(image);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // IHDR's colour type byte: 3, a palette image.
    expect(png[25]).toBe(3);

    const file = await decoded(png);
    expect(file.types).toEqual(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
    expect([file.width, file.height]).toEqual([width, height]);
    // 8 bits a pixel, colour type 3, deflate, adaptive filtering, no interlace.
    expect(file.format).toEqual([8, 3, 0, 0, 0]);
    const entries = image.palette.length / 4;
    expect(file.colours).toEqual(
      Array.from({ length: entries }, (_, entry) => [
        ...image.palette.subarray(entry * 4, entry * 4 + 3),
      ]).flat(),
    );
    // Entry 0 is transparent and every other one opaque: tRNS stops after it.
    expect(file.alphas).toEqual([0]);
    expect(file.indices).toEqual(image.indices);
  });

  it("keeps every alpha up to the last translucent entry", async () => {
    const image: IndexedImage = {
      palette: new Uint8Array([0, 0, 0, 0, 10, 20, 30, 255, 40, 50, 60, 128, 70, 80, 90, 255]),
      indices: new Uint8Array([0, 1, 2, 3, 3, 2]),
      width: 3,
      height: 2,
    };
    const file = await decoded(await encodeIndexedPng(image));
    expect(file.alphas).toEqual([0, 255, 128]);
    expect(file.colours).toEqual([0, 0, 0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
    expect(file.indices).toEqual(image.indices);
  });

  it("leaves tRNS out when every entry is opaque", async () => {
    const image: IndexedImage = {
      palette: new Uint8Array([1, 2, 3, 255]),
      indices: new Uint8Array([0, 0]),
      width: 1,
      height: 2,
    };
    const file = await decoded(await encodeIndexedPng(image));
    expect(file.types).toEqual(["IHDR", "PLTE", "IDAT", "IEND"]);
    expect(file.alphas).toBeNull();
  });

  it("writes a picture with nothing visible", async () => {
    const image = reduceToIndexedColors(new Uint8Array(16), 2, 2);
    const file = await decoded(await encodeIndexedPng(image));
    expect(file.colours).toEqual([0, 0, 0]);
    expect(file.alphas).toEqual([0]);
    expect(file.indices).toEqual(new Uint8Array(4));
  });

  it("refuses a mismatched image", async () => {
    const image: IndexedImage = {
      palette: new Uint8Array([0, 0, 0, 0]),
      indices: new Uint8Array(3),
      width: 2,
      height: 2,
    };
    await expect(encodeIndexedPng(image)).rejects.toThrow(RangeError);
    await expect(
      encodeIndexedPng({ ...image, palette: new Uint8Array(0), indices: new Uint8Array(4) }),
    ).rejects.toThrow(RangeError);
  });
});
