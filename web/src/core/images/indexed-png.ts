// Writes an IndexedImage as a palette PNG (colour type 3, 8 bits a pixel),
// the kind every browser and image library reads. Still a `.png`, so storage
// paths, upload types and every client stay as they are.
//
// The same chunks as GuapoCore's IndexedPNG.swift. The browser's deflate
// isn't Apple's, so the files differ byte for byte, but they decode to the
// same pixels.

import { indexedColorCount, MAX_INDEXED_COLORS, type IndexedImage } from "./indexed-colors";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** The image as a PNG file. Throws for an image whose sizes don't add up. */
export async function encodeIndexedPng(image: IndexedImage): Promise<Uint8Array<ArrayBuffer>> {
  const entries = indexedColorCount(image);
  if (
    entries < 1 ||
    entries > MAX_INDEXED_COLORS ||
    image.indices.length !== image.width * image.height ||
    image.width <= 0 ||
    image.height <= 0
  ) {
    throw new RangeError("The palette image's sizes don't add up.");
  }

  // Each row starts with its filter type: 0, none (the best for palette images).
  const scanlines = new Uint8Array((image.width + 1) * image.height);
  for (let row = 0; row < image.height; row += 1) {
    scanlines.set(
      image.indices.subarray(row * image.width, (row + 1) * image.width),
      row * (image.width + 1) + 1,
    );
  }
  const compressed = await zlib(scanlines);

  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, image.width);
  headerView.setUint32(4, image.height);
  header.set([8, 3, 0, 0, 0], 8);

  const colours = new Uint8Array(entries * 3);
  const alphas: number[] = [];
  for (let entry = 0; entry < entries; entry += 1) {
    colours.set(image.palette.subarray(entry * 4, entry * 4 + 3), entry * 3);
    alphas.push(image.palette[entry * 4 + 3] ?? 255);
  }
  // Trailing opaque entries can be left out of tRNS.
  while (alphas.length > 0 && alphas[alphas.length - 1] === 255) alphas.pop();

  const chunks = [chunk("IHDR", header), chunk("PLTE", colours)];
  if (alphas.length > 0) chunks.push(chunk("tRNS", new Uint8Array(alphas)));
  chunks.push(chunk("IDAT", compressed), chunk("IEND", new Uint8Array(0)));
  return concatenated([new Uint8Array(SIGNATURE), ...chunks]);
}

/**
 * The zlib stream PNG wants. The Compression Streams API's "deflate" is
 * zlib's format already: header, DEFLATE data and Adler-32.
 */
async function zlib(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  // Written while it's read: a stream that isn't drained stops taking input.
  const written = writer.write(bytes).then(() => writer.close());
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const reader = stream.readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  await written;
  return concatenated(parts);
}

/** Length, type, body and the CRC of type and body. */
function chunk(type: string, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(12 + body.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, body.length);
  for (let index = 0; index < 4; index += 1) bytes[4 + index] = type.charCodeAt(index);
  bytes.set(body, 8);
  view.setUint32(8 + body.length, crc32(bytes.subarray(4, 8 + body.length)));
  return bytes;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value;
});

/** The CRC-32 PNG chunks end with (the same as zlib's and gzip's). */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concatenated(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}
