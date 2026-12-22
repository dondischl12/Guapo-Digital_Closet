import type { ClosetBackend } from "./backend";
import { encodeJpeg, decodePhoto } from "./photos";
import { cutoutTool } from "./cutout/cutoutTool";

// A white studio backdrop can be removed even without WebGPU. Keep white prints
// surrounded by fabric. Reject an empty or ambiguous mask instead of saving it.
export function clearBackdrop(bytes: Uint8ClampedArray, width: number, height: number) {
  const todo: number[] = [];
  const visit = (i: number) => {
    const p = i * 4;
    if (!bytes[p + 3] || Math.min(bytes[p] ?? 0, bytes[p + 1] ?? 0, bytes[p + 2] ?? 0) < 237)
      return;
    bytes[p + 3] = 0;
    todo.push(i);
  };
  const n = width * height;
  for (let x = 0; x < width; x++) {
    visit(x);
    visit(n - width + x);
  }
  for (let y = 0; y < n; y += width) {
    visit(y);
    visit(y + width - 1);
  }
  for (let j = 0; j < todo.length; j++) {
    const i = todo[j] ?? 0;
    if (i % width) visit(i - 1);
    if ((i + 1) % width) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < n - width) visit(i + width);
  }
  if (todo.length < n * 0.05 || todo.length > n * 0.95) throw new Error("Unclear silhouette");
  let left = width,
    right = 0,
    top = height,
    bottom = 0;
  for (let i = 0; i < n; i++) {
    if (!bytes[i * 4 + 3]) continue;
    const x = i % width,
      y = Math.floor(i / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

export async function reshootPhoto(backend: ClosetBackend, original: Blob, signal: AbortSignal) {
  if (!backend.reshoot) throw new Error("Studio unavailable");
  const image = await decodePhoto(original);
  let jpeg: Blob;
  try {
    jpeg = await encodeJpeg(image, { maxSide: 504, quality: 0.92 });
  } finally {
    image.close();
  }
  signal.throwIfAborted();
  const response = await backend.reshoot(jpeg, signal);
  const gpu = (await cutoutTool().check()).kind === "ready";
  return studioCutout(response, gpu, signal);
}

async function studioCutout(blob: Blob, gpu: boolean, signal: AbortSignal) {
  const bitmap = await decodePhoto(blob);
  try {
    signal.throwIfAborted();
    if (gpu) {
      const tool = cutoutTool();
      await tool.start(() => {}, signal);
      const result = await tool.cut(bitmap, signal);
      if (result.kind !== "cutout" || result.runsOffPhoto) throw new Error("Incomplete reshoot");
      return result.plain;
    }
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const { left, top, width, height } = clearBackdrop(pixels.data, bitmap.width, bitmap.height);
    canvas.width = width;
    canvas.height = height;
    ctx.putImageData(pixels, -left, -top);
    const png = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/png");
    });
    if (!png) throw new Error("Encoding failed");
    return { png, width, height };
  } finally {
    bitmap.close();
  }
}
