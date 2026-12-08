/**
 * The cutout tool's two files, pinned by size and SHA-256: the worker keeps
 * only a download that matches.
 */

/**
 * ISNet (general use), cut down to its mask output and stored as 16-bit
 * floats by web/scripts/cutout_model.py, which checks it builds to exactly
 * these bytes. Served from web/public/models/. A new build gets a new name,
 * so browsers holding the old one download the new one.
 */
export const MODEL_FILE = {
  path: "models/isnet-fp16-v1.onnx",
  bytes: 90_447_799,
  sha256: "281bde9eb4397ec3310b1afa0c1022a8fbdabca3bb4dccdfb6da2c44b5ea8b90",
} as const;

/**
 * ONNX Runtime's WebAssembly (the WebGPU build), from the onnxruntime-web
 * package. A test checks these against the installed package, so updating
 * the package means updating them.
 */
export const WASM_FILE = {
  package: "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm",
  bytes: 28_747_738,
  sha256: "ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec",
} as const;
