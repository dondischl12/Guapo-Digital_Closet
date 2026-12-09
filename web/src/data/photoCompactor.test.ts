import { beforeEach, describe, expect, it, vi } from "vitest";
import { reduceToIndexedColors } from "../core/images/indexed-colors";
import { encodeIndexedPng } from "../core/images/indexed-png";
import { sampleCloset } from "../core/samples/sample-closet";
import { BOSTON, TEST_TODAY } from "../core/test-support";
import type { Item } from "../core/models/item";
import { cutoutPhotoPath, originalPhotoPath } from "../core/models/records";
import { BackendError } from "./errors";
import {
  cutoutNeedsShrinking,
  jpegSize,
  originalNeedsShrinking,
  pngHeader,
  PhotoCompactor,
  type CompactorBackend,
  type CompactorTools,
} from "./photoCompactor";

// Mirrors GuapoTests/PhotoCompactorTests.swift. Node can't draw pictures, so
// the shrinking itself (a canvas and a worker in the browser) is stood in
// for; what's tested is what gets downloaded, decided, written and remembered.

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

const OWNER = "11111111-1111-4111-8111-111111111111";

// MARK: Pictures, as far as their headers go

/** A PNG's signature and IHDR, then a few bytes standing in for the rest. */
function pngHead(width: number, height: number, colorType: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(41);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, colorType, 0, 0, 0], 24);
  return bytes;
}

/** A full-colour cutout, as pieces were stored before (colour type 6: RGBA). */
const bigCutout = () => new Blob([pngHead(1300, 500, 6)], { type: "image/png" });

/** A real palette PNG, as storedCutout writes them. */
async function smallCutout(width = 40, height = 30): Promise<Blob> {
  const rgba = new Uint8Array(width * height * 4).map((_, index) =>
    index % 4 === 3 ? 255 : index % 251,
  );
  const png = await encodeIndexedPng(reduceToIndexedColors(rgba, width, height));
  return new Blob([png], { type: "image/png" });
}

function segment(marker: number, body: readonly number[]): number[] {
  const length = body.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...body];
}

/** A JPEG's markers up to its first scan: APP0, optionally EXIF, tables, the frame. */
function jpegHead(
  width: number,
  height: number,
  { frame = 0xc0, exif = false }: { frame?: number; exif?: boolean } = {},
): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    0xff,
    0xd8,
    ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...(exif
      ? segment(
          0xe1,
          Array.from({ length: 300 }, (_, index) => index % 256),
        )
      : []),
    ...segment(
      0xdb,
      Array.from({ length: 65 }, () => 1),
    ),
    // A fill byte before the frame header is allowed.
    0xff,
    ...segment(frame, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]),
    ...segment(0xc4, [0, ...Array.from({ length: 16 }, () => 0)]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]),
    0x12,
    0x34,
    0xff,
    0xd9,
  ]);
}

const photo = (width: number, height: number) =>
  new Blob([jpegHead(width, height)], { type: "image/jpeg" });

// MARK: A fake server

type Call = "downloadPhoto" | "replacePhoto";

class FakeBackend implements CompactorBackend {
  isDemo = false;
  readonly files = new Map<string, Blob>();
  readonly replaced = new Map<string, Blob>();
  readonly calls: { readonly call: Call; readonly path: string }[] = [];
  readonly failures = new Map<Call, Error>();

  count(call: Call): number {
    return this.calls.filter((each) => each.call === call).length;
  }

  downloadPhoto(path: string): Promise<Blob> {
    this.calls.push({ call: "downloadPhoto", path });
    const failure = this.failures.get("downloadPhoto");
    if (failure) return Promise.reject(failure);
    const file = this.files.get(path);
    return file ? Promise.resolve(file) : Promise.reject(new BackendError({ kind: "notFound" }));
  }

  replacePhoto(path: string, photo: Blob): Promise<void> {
    this.calls.push({ call: "replacePhoto", path });
    const failure = this.failures.get("replacePhoto");
    if (failure) return Promise.reject(failure);
    this.files.set(path, photo);
    this.replaced.set(path, photo);
    return Promise.resolve();
  }
}

/** Stand-ins for the canvas: a small palette PNG, and a 1600 × 1200 JPEG. */
const tools: CompactorTools = {
  shrinkCutout: () => smallCutout(),
  shrinkOriginal: () => Promise.resolve(photo(1600, 1200)),
  idle: () => Promise.resolve(),
};

function pieces(count: number): Item[] {
  const sample = sampleCloset(TEST_TODAY, BOSTON);
  return sample.items.slice(0, count).map((item) => ({
    ...item,
    imagePath: originalPhotoPath(OWNER, item.id),
    cutoutPath: cutoutPhotoPath(OWNER, item.id),
  }));
}

function setUp(items: readonly Item[] = pieces(1)) {
  const backend = new FakeBackend();
  const shown: string[] = [];
  const present = new Set(items.map((item) => item.id));
  const compactor = new PhotoCompactor(
    backend,
    {
      replaced: (path) => {
        shown.push(path);
      },
    },
    (id) => present.has(id),
    tools,
  );
  return { backend, compactor, shown, present };
}

function done(owner = OWNER): string[] {
  return JSON.parse(localStorage.getItem(`guapo.photoCompaction.v1.${owner}`) ?? "[]") as string[];
}

async function bytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

describe("Photo compactor: deciding", () => {
  it("reads what needs shrinking from the header", async () => {
    expect(cutoutNeedsShrinking(await bytes(bigCutout()))).toBe(true);
    expect(cutoutNeedsShrinking(await bytes(await smallCutout()))).toBe(false);
    // A palette PNG that's still too large, and an RGBA one that's small.
    expect(cutoutNeedsShrinking(pngHead(1300, 20, 3))).toBe(true);
    expect(cutoutNeedsShrinking(pngHead(1024, 700, 3))).toBe(false);
    expect(cutoutNeedsShrinking(pngHead(800, 600, 6))).toBe(true);
    expect(cutoutNeedsShrinking(jpegHead(40, 30)), "a JPEG isn't a cutout").toBe(false);
    expect(cutoutNeedsShrinking(new Uint8Array([0x89, 0x50])), "too short to read").toBe(false);

    expect(originalNeedsShrinking(jpegHead(2048, 1536))).toBe(true);
    expect(originalNeedsShrinking(jpegHead(1536, 2048))).toBe(true);
    expect(originalNeedsShrinking(jpegHead(1600, 1200))).toBe(false);
    expect(originalNeedsShrinking(pngHead(2000, 900, 2))).toBe(true);
    expect(originalNeedsShrinking(new Uint8Array([1, 2, 3])), "unreadable: left alone").toBe(false);
  });

  it("finds a JPEG's size past EXIF, fill bytes and progressive frames", () => {
    expect(jpegSize(jpegHead(2048, 1536, { exif: true }))).toEqual({ width: 2048, height: 1536 });
    expect(jpegSize(jpegHead(1200, 1600, { frame: 0xc2 }))).toEqual({ width: 1200, height: 1600 });
    // DHT shares the frame markers' range, but isn't one.
    const tablesFirst = new Uint8Array([
      0xff,
      0xd8,
      ...segment(0xc4, [0, 1, 2, 3]),
      ...segment(0xc0, [8, 0, 10, 0, 20, 1, 1, 0x11, 0]),
    ]);
    expect(jpegSize(tablesFirst)).toEqual({ width: 20, height: 10 });
    expect(jpegSize(new Uint8Array([0xff, 0xd8, ...segment(0xda, [1, 1])])), "no frame").toBeNull();
    expect(jpegSize(jpegHead(2048, 1536).subarray(0, 30)), "cut short").toBeNull();
    expect(jpegSize(pngHead(10, 10, 3))).toBeNull();
  });

  it("reads a PNG's size and colour type", async () => {
    expect(pngHeader(await bytes(await smallCutout(37, 23)))).toEqual({
      width: 37,
      height: 23,
      colorType: 3,
    });
    expect(pngHeader(jpegHead(10, 10))).toBeNull();
  });
});

describe("Photo compactor", () => {
  beforeEach(() => {
    Object.assign(globalThis, { localStorage: new MemoryStorage() });
  });

  it("stores old pieces small, once", async () => {
    const [item] = pieces(1);
    if (!item) throw new Error("no sample piece");
    const { backend, compactor, shown } = setUp([item]);
    backend.files.set(item.cutoutPath, bigCutout());
    backend.files.set(item.imagePath, photo(2048, 1536));

    compactor.start([item], OWNER);
    await compactor.finish();

    const cutout = backend.replaced.get(item.cutoutPath);
    expect(cutout && cutoutNeedsShrinking(await bytes(cutout))).toBe(false);
    const original = backend.replaced.get(item.imagePath);
    expect(original && jpegSize(await bytes(original))).toEqual({ width: 1600, height: 1200 });
    // The original first: a small cutout must mean the whole piece is done.
    expect(backend.calls.filter((each) => each.call === "replacePhoto")).toEqual([
      { call: "replacePhoto", path: item.imagePath },
      { call: "replacePhoto", path: item.cutoutPath },
    ]);
    expect(shown).toEqual([item.imagePath, item.cutoutPath]);
    expect(done()).toEqual([item.id]);

    // Remembered: the next visit doesn't even download it.
    const downloads = backend.count("downloadPhoto");
    compactor.start([item], OWNER);
    await compactor.finish();
    expect(backend.count("downloadPhoto")).toBe(downloads);
  });

  it("only checks a piece saved small", async () => {
    const [item] = pieces(1);
    if (!item) throw new Error("no sample piece");
    const { backend, compactor } = setUp([item]);
    backend.files.set(item.cutoutPath, await smallCutout());
    backend.files.set(item.imagePath, photo(1600, 1200));

    compactor.start([item], OWNER);
    await compactor.finish();

    expect(backend.count("replacePhoto")).toBe(0);
    expect(backend.count("downloadPhoto"), "a small cutout means the original is small too").toBe(
      1,
    );
    expect(done()).toEqual([item.id]);
  });

  it("shrinks the original of a piece that kept its photo, and leaves its JPEG alone", async () => {
    const [sample] = pieces(1);
    if (!sample) throw new Error("no sample piece");
    const item = { ...sample, cutoutPath: sample.cutoutPath.replace(/\.png$/, ".jpg") };
    const { backend, compactor } = setUp([item]);
    backend.files.set(item.cutoutPath, photo(1024, 768));
    backend.files.set(item.imagePath, photo(2048, 1536));

    compactor.start([item], OWNER);
    await compactor.finish();

    expect(backend.calls).toEqual([
      { call: "downloadPhoto", path: item.imagePath },
      { call: "replacePhoto", path: item.imagePath },
    ]);
    expect(done()).toEqual([item.id]);
  });

  it("tries a failed piece again next time", async () => {
    const [item] = pieces(1);
    if (!item) throw new Error("no sample piece");
    const { backend, compactor } = setUp([item]);
    backend.files.set(item.cutoutPath, bigCutout());
    backend.files.set(item.imagePath, photo(2048, 1536));
    backend.failures.set(
      "replacePhoto",
      new BackendError({ kind: "server", detail: "storage 500" }),
    );

    compactor.start([item], OWNER);
    await compactor.finish();
    expect(done()).toEqual([]);

    backend.failures.delete("replacePhoto");
    compactor.start([item], OWNER);
    await compactor.finish();
    expect(done()).toEqual([item.id]);
  });

  it("goes on to the next piece after one fails, but stops for the visit when offline", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const items = pieces(3);
    const { backend, compactor } = setUp(items);
    for (const item of items) {
      backend.files.set(item.cutoutPath, bigCutout());
      backend.files.set(item.imagePath, photo(1600, 1200));
    }
    let failures = 0;
    const failing = new PhotoCompactor(backend, { replaced: () => undefined }, () => true, {
      ...tools,
      shrinkCutout: () => {
        failures += 1;
        return failures === 1 ? Promise.reject(new Error("bad picture")) : smallCutout();
      },
    });
    failing.start(items, OWNER);
    await failing.finish();
    expect(done()).toEqual(items.slice(1).map((item) => item.id));
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();

    localStorage.removeItem(`guapo.photoCompaction.v1.${OWNER}`);
    backend.calls.length = 0;
    backend.failures.set("downloadPhoto", new BackendError({ kind: "offline" }));
    compactor.start(items, OWNER);
    await compactor.finish();
    expect(backend.count("downloadPhoto")).toBe(1);
    expect(done()).toEqual([]);
  });

  it("has nothing to shrink when the photos are missing", async () => {
    const [item] = pieces(1);
    if (!item) throw new Error("no sample piece");
    const { backend, compactor } = setUp([item]);

    compactor.start([item], OWNER);
    await compactor.finish();

    expect(backend.count("replacePhoto")).toBe(0);
    expect(done()).toEqual([item.id]);
  });

  it("doesn't write back the photos of a piece deleted meanwhile", async () => {
    const [item] = pieces(1);
    if (!item) throw new Error("no sample piece");
    const { backend, compactor, present } = setUp([item]);
    backend.files.set(item.cutoutPath, bigCutout());
    backend.files.set(item.imagePath, photo(2048, 1536));
    present.delete(item.id);

    compactor.start([item], OWNER);
    await compactor.finish();

    expect(backend.count("replacePhoto")).toBe(0);
    expect(done()).toEqual([]);
  });

  it("stops on sign-out: nothing more is downloaded, written or remembered", async () => {
    const items = pieces(2);
    let release: () => void = () => undefined;
    const backend = new FakeBackend();
    for (const item of items) {
      backend.files.set(item.cutoutPath, bigCutout());
      backend.files.set(item.imagePath, photo(2048, 1536));
    }
    const compactor = new PhotoCompactor(backend, { replaced: () => undefined }, () => true, {
      ...tools,
      // The first piece's cutout is being shrunk when the person signs out.
      shrinkCutout: () =>
        new Promise((resolve) => {
          release = () => {
            void smallCutout().then(resolve);
          };
        }),
    });

    compactor.start(items, OWNER);
    await new Promise((resolve) => setTimeout(resolve, 10));
    compactor.stop();
    release();
    await compactor.finish();

    expect(backend.calls.map((each) => each.path)).not.toContain(items[1]?.cutoutPath);
    expect(backend.replaced.has(items[0]?.cutoutPath ?? "")).toBe(false);
    expect(done()).toEqual([]);
  });

  it("never runs in demo mode", async () => {
    const [item] = pieces(1);
    if (!item) throw new Error("no sample piece");
    const { backend, compactor } = setUp([item]);
    backend.isDemo = true;
    backend.files.set(item.cutoutPath, bigCutout());

    compactor.start([item], OWNER);
    await compactor.finish();

    expect(backend.calls).toEqual([]);
  });

  it("remembers each person's pieces apart, and forgets pieces that are gone", async () => {
    const items = pieces(2);
    const [first, second] = items;
    if (!first || !second) throw new Error("no sample pieces");
    const other = "22222222-2222-4222-8222-222222222222";
    localStorage.setItem(
      `guapo.photoCompaction.v1.${OWNER}`,
      JSON.stringify([first.id, "0c0a7000-0000-4000-8000-000000000999"]),
    );
    const { backend, compactor } = setUp(items);

    compactor.start(items, OWNER);
    await compactor.finish();
    expect(done().sort()).toEqual([first.id, second.id].sort());
    expect(backend.calls.map((each) => each.path)).not.toContain(first.cutoutPath);
    expect(done(other)).toEqual([]);
  });
});
