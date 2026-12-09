/**
 * What the page and the cutout worker say to each other. Each request has
 * an id; the worker answers it once (and may send progress for it first).
 * The worker handles one request at a time, in order.
 */

/** A file the worker downloads once and keeps in the browser's Cache Storage. */
export interface ToolFile {
  readonly url: string;
  readonly bytes: number;
  /** Lowercase hex. A download that doesn't match is thrown away, never kept. */
  readonly sha256: string;
}

export type CutoutRequest =
  /** Can this browser run the tool, and is it already on this device? */
  | { readonly id: number; readonly type: "check"; readonly files: readonly ToolFile[] }
  /** Read the files into memory: from Cache Storage, or downloaded (with progress). */
  | {
      readonly id: number;
      readonly type: "load";
      readonly model: ToolFile;
      readonly wasm: ToolFile;
    }
  /** Start the model on the GPU from the loaded files. */
  | { readonly id: number; readonly type: "start" }
  /** Cut the piece out of this photo (≤ 2048 px, opaque); the bitmap is transferred. */
  | { readonly id: number; readonly type: "cut"; readonly photo: ImageBitmap };

export type CheckResult =
  | { readonly kind: "unsupported"; readonly reason: string }
  | { readonly kind: "supported"; readonly missingBytes: number };

/** A transparent PNG cropped to the piece, ≤ 1400 px on its long side. */
export interface CutoutPicture {
  readonly png: Blob;
  readonly width: number;
  readonly height: number;
}

export type CutResult =
  | {
      readonly kind: "cutout";
      /** The catalog version: straightened and touched up (see core/images/touch-up). */
      readonly touchedUp: CutoutPicture;
      /** The cutout as shot, for the review's "Original" toggle. */
      readonly plain: CutoutPicture;
      /** The catalog version on white, ≤ 768 px JPEG: what the tagger reads. */
      readonly forTagging: Blob;
      /** Separate shapes found; one shoe on its own is drawn as a pair. */
      readonly pieces: number;
      /** The piece runs off the photo's edge, so part of it is missing. */
      readonly runsOffPhoto: boolean;
    }
  /** The model ran but its mask isn't one to keep: the photo stays as is. */
  | { readonly kind: "rejected"; readonly reason: string };

export type CutoutReply =
  | { readonly id: number; readonly type: "checked"; readonly result: CheckResult }
  | {
      readonly id: number;
      readonly type: "progress";
      readonly loaded: number;
      readonly total: number;
    }
  | { readonly id: number; readonly type: "loaded" }
  | { readonly id: number; readonly type: "started" }
  | { readonly id: number; readonly type: "cut"; readonly result: CutResult }
  | { readonly id: number; readonly type: "failed"; readonly message: string };
