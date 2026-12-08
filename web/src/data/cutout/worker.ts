import type { InferenceSession } from "onnxruntime-web/webgpu";
import { CUTOUT_MAX_SIDE, fittedSize, FOR_TAGGING } from "../photos";
import {
  countPieces,
  judgeMask,
  measureMask,
  MODEL_SIDE,
  normalizeMask,
  photoCrop,
  toModelInput,
} from "./mask";
import type { CheckResult, CutoutReply, CutoutRequest, CutResult, ToolFile } from "./protocol";

/**
 * The cutout worker: runs the background-removal model on the phone's or
 * computer's GPU (WebGPU), off the page's thread, so the sheet never
 * stutters. Nothing leaves the device: the photo goes in, a mask comes out.
 * The model and runtime are downloaded once and kept in Cache Storage.
 */

interface WorkerScope {
  onmessage: ((event: MessageEvent<CutoutRequest>) => void) | null;
  postMessage(message: CutoutReply, transfer?: Transferable[]): void;
}
const scope = self as unknown as WorkerScope;

type Ort = typeof import("onnxruntime-web/webgpu");

/** One name per tool version: older versions' files are deleted when a new one starts. */
const CACHE_NAME = "guapo-cutout";
/** The storage bucket takes files up to 10 MB; a cutout this big keeps the photo instead. */
const MAX_PNG_BYTES = 9 * 1024 * 1024;

let ort: Ort | null = null;
let session: InferenceSession | null = null;
/** The files, between loading them and starting the model. */
let loaded: { readonly model: ArrayBuffer; readonly wasm: ArrayBuffer } | null = null;

// One request at a time, in the order they came.
let queue: Promise<void> = Promise.resolve();
scope.onmessage = (event) => {
  const request = event.data;
  queue = queue.then(() => handle(request));
};

async function handle(request: CutoutRequest): Promise<void> {
  try {
    switch (request.type) {
      case "check":
        reply({ id: request.id, type: "checked", result: await check(request.files) });
        return;
      case "load":
        await load(request.id, request.model, request.wasm);
        reply({ id: request.id, type: "loaded" });
        return;
      case "start":
        await start();
        reply({ id: request.id, type: "started" });
        return;
      case "cut":
        reply({ id: request.id, type: "cut", result: await cut(request.photo) });
        return;
    }
  } catch (error) {
    reply({
      id: request.id,
      type: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function reply(message: CutoutReply): void {
  scope.postMessage(message);
}

// MARK: Check

async function check(files: readonly ToolFile[]): Promise<CheckResult> {
  const reason = await missingCapability();
  if (reason) return { kind: "unsupported", reason };
  const cache = await openCache();
  let missingBytes = 0;
  for (const file of files) {
    if (!(await cache?.match(file.url))) missingBytes += file.bytes;
  }
  return { kind: "supported", missingBytes };
}

/** What this browser lacks to run the tool, or null when it has it all. */
async function missingCapability(): Promise<string | null> {
  if (typeof OffscreenCanvas === "undefined") return "no OffscreenCanvas";
  if (!new OffscreenCanvas(1, 1).getContext("2d")) return "no 2D OffscreenCanvas";
  if (!("gpu" in navigator)) return "no WebGPU";
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return "no WebGPU adapter";
  // The model's weights are 16-bit floats (half the download of 32-bit).
  if (!adapter.features.has("shader-f16")) return "no 16-bit float shaders";
  return null;
}

// MARK: Load and start

async function load(id: number, model: ToolFile, wasm: ToolFile): Promise<void> {
  if (session || loaded) return;
  const cache = await openCache();
  await forgetOtherFiles(cache, [model.url, wasm.url]);

  // Progress counts only what has to be downloaded.
  let total = 0;
  for (const file of [wasm, model]) {
    if (!(await cache?.match(file.url))) total += file.bytes;
  }
  let done = 0;
  let lastReport = 0;
  const onBytes = (count: number) => {
    done += count;
    const now = performance.now();
    if (now - lastReport > 120 || done === total) {
      lastReport = now;
      reply({ id, type: "progress", loaded: done, total });
    }
  };
  loaded = {
    wasm: await fetchOnce(cache, wasm, onBytes),
    model: await fetchOnce(cache, model, onBytes),
  };
}

async function start(): Promise<void> {
  if (session) return;
  if (!loaded) throw new Error("The cutout tool isn't loaded.");
  const files = loaded;
  ort ??= await import("onnxruntime-web/webgpu");
  // Pages can't send the headers that enable threads; one thread is enough,
  // since the GPU does the work.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = files.wasm;
  ort.env.logLevel = "error";
  session = await ort.InferenceSession.create(new Uint8Array(files.model), {
    executionProviders: ["webgpu"],
    graphOptimizationLevel: "all",
  });
  // The weights are on the GPU now; let go of the download.
  loaded = null;
}

async function openCache(): Promise<Cache | null> {
  try {
    return "caches" in self ? await caches.open(CACHE_NAME) : null;
  } catch {
    // Some private windows have no Cache Storage: download each time.
    return null;
  }
}

async function forgetOtherFiles(cache: Cache | null, keep: readonly string[]): Promise<void> {
  if (!cache) return;
  for (const request of await cache.keys()) {
    if (!keep.includes(request.url)) await cache.delete(request);
  }
}

/** The file's bytes from Cache Storage, or downloaded, checked and then kept there. */
async function fetchOnce(
  cache: Cache | null,
  file: ToolFile,
  onBytes: (count: number) => void,
): Promise<ArrayBuffer> {
  const kept = await cache?.match(file.url);
  if (kept) return kept.arrayBuffer();

  // Cache Storage keeps it; the HTTP cache needn't hold a second copy.
  const response = await fetch(file.url, { cache: "no-store" });
  if (!response.ok || !response.body) {
    throw new Error(`Couldn't download the cutout tool (HTTP ${response.status}).`);
  }
  const bytes = new Uint8Array(file.bytes);
  let offset = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.byteLength > bytes.byteLength) {
      await reader.cancel();
      throw new Error("The cutout tool download was larger than expected.");
    }
    bytes.set(value, offset);
    offset += value.byteLength;
    onBytes(value.byteLength);
  }
  if (offset !== bytes.byteLength) throw new Error("The cutout tool download was cut short.");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  if (hex(digest) !== file.sha256) throw new Error("The cutout tool download was damaged.");

  try {
    await cache?.put(
      file.url,
      new Response(bytes.buffer, {
        headers: { "Content-Type": "application/octet-stream" },
      }),
    );
    // Ask the browser not to clear it under storage pressure (it may say no).
    await navigator.storage.persist();
  } catch {
    // Storage full: it works this time and downloads again next time.
  }
  return bytes.buffer;
}

function hex(digest: ArrayBuffer): string {
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// MARK: Cut

async function cut(photo: ImageBitmap): Promise<CutResult> {
  try {
    if (!ort || !session) throw new Error("The cutout tool isn't started.");
    const mask = await predictMask(ort, session, photo);
    if (!mask) return { kind: "rejected", reason: "empty" };
    const verdict = judgeMask(measureMask(mask));
    if (!verdict.keep) return { kind: "rejected", reason: verdict.reason };

    const crop = photoCrop(verdict.bounds, photo);
    const size = fittedSize(crop.width, crop.height, CUTOUT_MAX_SIDE);
    const cutout = new OffscreenCanvas(size.width, size.height);
    const context = context2d(cutout);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      photo,
      crop.x,
      crop.y,
      crop.width,
      crop.height,
      0,
      0,
      size.width,
      size.height,
    );
    // Keep the photo only where the mask is, as opaque as the mask is.
    context.globalCompositeOperation = "destination-in";
    const sx = MODEL_SIDE / photo.width;
    const sy = MODEL_SIDE / photo.height;
    context.drawImage(
      maskImage(mask),
      crop.x * sx,
      crop.y * sy,
      crop.width * sx,
      crop.height * sy,
      0,
      0,
      size.width,
      size.height,
    );
    const png = await cutout.convertToBlob({ type: "image/png" });
    if (png.size > MAX_PNG_BYTES) return { kind: "rejected", reason: "large" };

    return {
      kind: "cutout",
      png,
      forTagging: await onWhite(cutout),
      width: size.width,
      height: size.height,
      pieces: countPieces(mask),
    };
  } finally {
    photo.close();
  }
}

/** The model's mask for the photo, 0…1 per pixel of its square; null when it found nothing. */
async function predictMask(
  runtime: Ort,
  model: InferenceSession,
  photo: ImageBitmap,
): Promise<Float32Array | null> {
  // Stretched to the model's square, as rembg does; the mask is stretched back.
  const square = new OffscreenCanvas(MODEL_SIDE, MODEL_SIDE);
  const context = context2d(square);
  context.imageSmoothingQuality = "high";
  context.drawImage(photo, 0, 0, MODEL_SIDE, MODEL_SIDE);
  const pixels = context.getImageData(0, 0, MODEL_SIDE, MODEL_SIDE).data;

  const [inputName] = model.inputNames;
  const [outputName] = model.outputNames;
  if (!inputName || !outputName) throw new Error("The cutout model has no input or output.");
  const input = new runtime.Tensor("float32", toModelInput(pixels), [1, 3, MODEL_SIDE, MODEL_SIDE]);
  const outputs = await model.run({ [inputName]: input });
  input.dispose();
  const output = outputs[outputName];
  if (output?.type !== "float32") throw new Error("The cutout model answered in an unknown form.");
  const data = await output.getData();
  output.dispose();
  if (!(data instanceof Float32Array) || data.length !== MODEL_SIDE * MODEL_SIDE) {
    throw new Error("The cutout model answered in an unknown form.");
  }
  return normalizeMask(Float32Array.from(data));
}

/** The mask as an image whose alpha is the mask, at the model's square. */
function maskImage(mask: Float32Array): OffscreenCanvas {
  const canvas = new OffscreenCanvas(MODEL_SIDE, MODEL_SIDE);
  const context = context2d(canvas);
  const image = context.createImageData(MODEL_SIDE, MODEL_SIDE);
  for (let i = 0; i < mask.length; i += 1) {
    image.data[i * 4 + 3] = Math.round((mask[i] ?? 0) * 255);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/** The cutout flattened on white, as the tagger reads it. */
async function onWhite(cutout: OffscreenCanvas): Promise<Blob> {
  const size = fittedSize(cutout.width, cutout.height, FOR_TAGGING.maxSide);
  const canvas = new OffscreenCanvas(size.width, size.height);
  const context = context2d(canvas);
  context.fillStyle = FOR_TAGGING.background ?? "#ffffff";
  context.fillRect(0, 0, size.width, size.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(cutout, 0, 0, size.width, size.height);
  return canvas.convertToBlob({ type: "image/jpeg", quality: FOR_TAGGING.quality ?? 0.8 });
}

function context2d(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't draw off-screen.");
  return context;
}
