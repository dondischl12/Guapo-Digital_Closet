import { reduceToIndexedColors } from "../core/images/indexed-colors";
import { encodeIndexedPng } from "../core/images/indexed-png";

/**
 * Turns a cutout's pixels into its palette PNG, off the page's thread:
 * choosing the colours for a full-size cutout takes a phone the better part
 * of a second, long enough to stall scrolling. One request a worker; the
 * page starts a worker for each cutout and ends it after.
 */

export interface PaletteRequest {
  /** RGBA, straight alpha, as getImageData reads it. */
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
  readonly width: number;
  readonly height: number;
}

export type PaletteReply = { readonly png: Uint8Array<ArrayBuffer> } | { readonly failure: string };

interface WorkerScope {
  onmessage: ((event: MessageEvent<PaletteRequest>) => void) | null;
  postMessage(message: PaletteReply, transfer?: Transferable[]): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  void palettePng(event.data).then((reply) => {
    scope.postMessage(reply, "png" in reply ? [reply.png.buffer] : []);
  });
};

async function palettePng({ rgba, width, height }: PaletteRequest): Promise<PaletteReply> {
  try {
    return { png: await encodeIndexedPng(reduceToIndexedColors(rgba, width, height)) };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}
