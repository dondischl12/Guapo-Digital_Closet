import type { Item } from "../core/models/item";
import type { ClosetBackend } from "./backend";
import { BackendError } from "./errors";
import { ORIGINAL, STORED_CUTOUT_MAX_SIDE, storedCutout, storedOriginal } from "./photos";
import type { PhotoUrls } from "./photoUrls";

/**
 * Shrinks the photos of pieces saved before they were stored small: a
 * cutout becomes a 1024 px palette PNG (storedCutout), an original a
 * 1600 px JPEG. They look the same; storage (the free project's 1 GB,
 * shared by everyone) and downloads shrink about sevenfold. The same paths,
 * so nothing else changes. A port of the iPhone app's PhotoCompactor.
 *
 * Runs once the server's closet is in, quietly: one piece at a time, in the
 * page's idle moments, with the heavy part in a worker. A finished piece is
 * remembered in this browser and never downloaded again; one that fails is
 * tried again on the next visit. Never in demo mode.
 */
export class PhotoCompactor {
  /** Bumped by stop(): a run that started before it does nothing more. */
  private run = 0;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly backend: CompactorBackend,
    private readonly photos: Pick<PhotoUrls, "replaced">,
    /** Whether the piece is still in the closet (it may be deleted meanwhile). */
    private readonly hasPiece: (itemId: string) => boolean,
    private readonly tools: CompactorTools = BROWSER_TOOLS,
  ) {}

  /** Starts on the pieces not done yet; replaces any run in progress. */
  start(items: readonly Item[], owner: string): void {
    this.stop();
    if (this.backend.isDemo) return;
    // Pieces deleted since drop out of the list, so it never outgrows the closet.
    const ids = new Set(items.map((item) => item.id));
    const done = new Set([...readDone(owner)].filter((id) => ids.has(id)));
    saveDone(owner, done);
    const pending = items.filter((item) => !done.has(item.id));
    if (pending.length === 0) return;
    this.running = this.work(pending, owner, done, this.run);
  }

  /** Sign-out or another account: nothing more is downloaded, written or remembered. */
  stop(): void {
    this.run += 1;
  }

  /** Waits for the current run; for tests. */
  finish(): Promise<void> {
    return this.running;
  }

  private async work(
    pending: readonly Item[],
    owner: string,
    done: Set<string>,
    run: number,
  ): Promise<void> {
    for (const [index, item] of pending.entries()) {
      await this.tools.idle(index === 0);
      if (run !== this.run) return;
      const outcome = await this.compact(item, run);
      if (run !== this.run || outcome === "halt") return;
      if (outcome === "done") {
        done.add(item.id);
        saveDone(owner, done);
      }
    }
  }

  // MARK: One piece

  private async compact(item: Item, run: number): Promise<Outcome> {
    try {
      // The cutout goes last: a small cutout then means the original is done too.
      const cutout = isPng(item.cutoutPath) ? await this.download(item.cutoutPath) : null;
      if (cutout && !cutoutNeedsShrinking(await headOf(cutout))) return "done";
      if (run !== this.run) return "halt";

      const original = await this.download(item.imagePath);
      if (original && originalNeedsShrinking(new Uint8Array(await original.arrayBuffer()))) {
        const smaller = await this.tools.shrinkOriginal(original);
        if (!(await this.replace(item, item.imagePath, smaller, run))) return "retry";
      }
      if (cutout) {
        const smaller = await this.tools.shrinkCutout(cutout);
        if (!(await this.replace(item, item.cutoutPath, smaller, run))) return "retry";
      }
      return "done";
    } catch (error) {
      if (error instanceof BackendError && HALTING.has(error.failure.kind)) return "halt";
      console.warn("Couldn't shrink a piece's photos yet; trying again next visit.", error);
      return "retry";
    }
  }

  /** A photo that isn't there has nothing to shrink. */
  private async download(path: string): Promise<Blob | null> {
    try {
      return await this.backend.downloadPhoto(path);
    } catch (error) {
      if (error instanceof BackendError && error.failure.kind === "notFound") return null;
      throw error;
    }
  }

  /** Writes the smaller photo over the old one, unless the run stopped or the piece is gone. */
  private async replace(item: Item, path: string, photo: Blob, run: number): Promise<boolean> {
    // A piece deleted meanwhile has had its photos removed: writing one back would strand it.
    if (run !== this.run || !this.hasPiece(item.id)) return false;
    await this.backend.replacePhoto(path, photo);
    if (run === this.run) this.photos.replaced(path, photo);
    return true;
  }
}

/** What the compactor needs from the server. */
export type CompactorBackend = Pick<ClosetBackend, "isDemo" | "downloadPhoto" | "replacePhoto">;

/** The work a browser does; tests swap in their own. */
export interface CompactorTools {
  readonly shrinkCutout: (png: Blob) => Promise<Blob>;
  readonly shrinkOriginal: (photo: Blob) => Promise<Blob>;
  /** Resolves at a quiet moment to start the next piece; the first waits for the page to settle. */
  readonly idle: (first: boolean) => Promise<void>;
}

/** The first piece waits for the closet's photos and the day's looks to load. */
const FIRST_PAUSE_MS = 5_000;
const PAUSE_MS = 1_000;

const BROWSER_TOOLS: CompactorTools = {
  shrinkCutout: (png) => storedCutout(png, 0),
  shrinkOriginal: storedOriginal,
  idle: (first) =>
    new Promise((resolve) => {
      setTimeout(
        () => {
          // Where there's no requestIdleCallback (Safari), the pause alone will do.
          if (typeof requestIdleCallback === "function") {
            requestIdleCallback(
              () => {
                resolve();
              },
              { timeout: 10_000 },
            );
          } else {
            resolve();
          }
        },
        first ? FIRST_PAUSE_MS : PAUSE_MS,
      );
    }),
};

/**
 * "done": small now, or already was (or has no photos to shrink).
 * "retry": tried again next visit. "halt": the rest would fail the same way
 * (offline, signed out, the 250 MB limit), so they wait for the next visit.
 */
type Outcome = "done" | "retry" | "halt";

const HALTING = new Set<BackendError["failure"]["kind"]>(["offline", "notSignedIn", "storageFull"]);

// MARK: Deciding

/** A cutout path (a piece that keeps its photo has a JPEG instead). */
function isPng(path: string): boolean {
  return path.toLowerCase().endsWith(".png");
}

/** A PNG's header: signature, then IHDR's length, type, width, height, bit depth and colour type. */
const PNG_HEAD_BYTES = 26;

async function headOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(0, PNG_HEAD_BYTES).arrayBuffer());
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
/** IHDR's colour type for a palette image. */
const PALETTE_COLOR_TYPE = 3;

export interface PngHeader {
  readonly width: number;
  readonly height: number;
  readonly colorType: number;
}

/** Size and colour type from a PNG's first 26 bytes; null for anything else. */
export function pngHeader(bytes: Uint8Array): PngHeader | null {
  if (bytes.length < PNG_HEAD_BYTES) return null;
  if (PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20), colorType: bytes[25] ?? 0 };
}

/**
 * A JPEG's size, from its frame header (SOF), which comes before the image
 * data; null when there's none to read.
 */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1] ?? 0;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    // Markers with no length: TEM and the restart markers.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    // The image data or the end, and no frame header yet.
    if (marker === 0xda || marker === 0xd9) return null;
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (length < 2) return null;
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC), which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (offset + 9 > bytes.length) return null;
      const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
      const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * A cutout is small when it's a palette PNG (IHDR colour type 3) no longer
 * than STORED_CUTOUT_MAX_SIDE. Read from the header alone; anything that
 * isn't a PNG is left alone.
 */
export function cutoutNeedsShrinking(head: Uint8Array): boolean {
  const header = pngHeader(head);
  if (!header) return false;
  return (
    header.colorType !== PALETTE_COLOR_TYPE ||
    Math.max(header.width, header.height) > STORED_CUTOUT_MAX_SIDE
  );
}

/** An original is small at ORIGINAL's size or under. One whose size can't be read is left alone. */
export function originalNeedsShrinking(bytes: Uint8Array): boolean {
  const header = pngHeader(bytes);
  const size = header ?? jpegSize(bytes);
  if (!size) return false;
  return Math.max(size.width, size.height) > ORIGINAL.maxSide;
}

// MARK: Remembering

const doneKey = (owner: string) => `guapo.photoCompaction.v1.${owner}`;

/** Ids of the owner's pieces whose photos are small. An unreadable list starts over. */
function readDone(owner: string): Set<string> {
  try {
    const json = JSON.parse(localStorage.getItem(doneKey(owner)) ?? "[]") as unknown;
    return new Set(
      Array.isArray(json) ? json.filter((id): id is string => typeof id === "string") : [],
    );
  } catch {
    return new Set();
  }
}

function saveDone(owner: string, done: ReadonlySet<string>): void {
  try {
    localStorage.setItem(doneKey(owner), JSON.stringify([...done]));
  } catch {
    // Storage full or private mode: the next visit checks those pieces again.
  }
}
