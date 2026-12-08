import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url";
import { MODEL_FILE, WASM_FILE } from "./files";
import type { CheckResult, CutoutReply, CutoutRequest, CutResult, ToolFile } from "./protocol";

/**
 * Background removal on the website, the page's side: asks the cutout
 * worker whether this browser can run it, downloads it once (with
 * progress), and cuts pieces out. Everything runs on the device; the
 * photo never goes anywhere to be cut out.
 *
 * The tool is the ISNet model (16-bit, 86 MB; built by
 * web/scripts/cutout_model.py) and ONNX Runtime's WebAssembly (27 MB),
 * both served by this site. It needs WebGPU: Safari on iOS 26 and macOS 26,
 * Chrome and Edge on desktop and most Android phones. Elsewhere the piece
 * keeps its photo's background, as it always did.
 */

export type CutoutSupport =
  /** On this device and ready to start. */
  | { readonly kind: "ready" }
  /** This browser can run it, after a one-time download of this many bytes. */
  | { readonly kind: "download"; readonly bytes: number }
  /** Not here: no WebGPU, it crashed this tab before, or "not now" this visit. */
  | { readonly kind: "off" };

export class CutoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CutoutError";
  }
}

const UNFINISHED_KEY = "guapo.cutout.unfinished";
const DECLINED_KEY = "guapo.cutout.declined";
/** Two runs that never came back (the tab was killed mid-cut) turn the tool off here. */
const MAX_UNFINISHED = 2;
/** The worker lets go of the GPU this long after the Add sheet closes. */
const IDLE_MS = 2 * 60_000;
/** Silence this long from the worker means it's stuck. */
const STALL_MS = 90_000;

interface Call {
  readonly resolve: (reply: CutoutReply) => void;
  readonly reject: (error: Error) => void;
  readonly onProgress?: (loaded: number, total: number) => void;
  readonly touch: () => void;
}

export class CutoutTool {
  private worker: Worker | null = null;
  private started = false;
  private nextId = 1;
  private readonly calls = new Map<number, Call>();
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  /** Whether the tool can run here, and what it would take. Never throws. */
  async check(): Promise<CutoutSupport> {
    if (readNumber(localStorage, UNFINISHED_KEY) >= MAX_UNFINISHED) return { kind: "off" };
    if (this.started) return { kind: "ready" };
    try {
      const reply = await this.send({ type: "check", files: this.files() }, { stallMs: 15_000 });
      if (reply.type !== "checked") return { kind: "off" };
      const result: CheckResult = reply.result;
      if (result.kind === "unsupported") {
        console.warn(`Cutouts are off in this browser: ${result.reason}.`);
        return { kind: "off" };
      }
      if (result.missingBytes === 0) return { kind: "ready" };
      if (sessionStorage.getItem(DECLINED_KEY) === "1") return { kind: "off" };
      return { kind: "download", bytes: result.missingBytes };
    } catch (error) {
      console.warn("Cutouts are off: the check failed.", error);
      return { kind: "off" };
    }
  }

  /** "Keep the background" on the download offer: not asked again until the next visit. */
  declineForNow(): void {
    try {
      sessionStorage.setItem(DECLINED_KEY, "1");
    } catch {
      // No session storage: asked again next time, which is fine.
    }
  }

  /** Downloads what's missing (reporting progress), then starts the model. */
  async start(
    onProgress: (loaded: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<void> {
    if (this.started) return;
    const [model, wasm] = this.files();
    if (!model || !wasm) throw new CutoutError("The cutout tool is missing a file.");
    // Stopping mid-download stops the download: the worker goes with it.
    await this.send(
      { type: "load", model, wasm },
      { signal, stopOnAbort: true, onProgress, stallMs: STALL_MS },
    );
    // Starting the model is where a phone short on memory may kill the tab.
    await this.guarded(() =>
      this.send({ type: "start" }, { signal, stopOnAbort: true, stallMs: STALL_MS }),
    );
    this.started = true;
  }

  /** Cuts the piece out of the photo (the bitmap is handed over and closed). */
  async cut(photo: ImageBitmap, signal: AbortSignal): Promise<CutResult> {
    const reply = await this.guarded(() =>
      this.send({ type: "cut", photo }, { signal, transfer: [photo], stallMs: 60_000 }),
    );
    if (reply.type !== "cut") throw new CutoutError("The cutout tool answered out of turn.");
    return reply.result;
  }

  /** The Add sheet closed: let go of the GPU in a while, unless another piece comes first. */
  idle(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.stop();
    }, IDLE_MS);
  }

  /** Ends the worker now; anything still running fails with the reason (a cancellation by default). */
  stop(reason: Error = new DOMException("Stopped.", "AbortError")): void {
    clearTimeout(this.idleTimer);
    this.worker?.terminate();
    this.worker = null;
    this.started = false;
    const calls = [...this.calls.values()];
    this.calls.clear();
    for (const call of calls) call.reject(reason);
  }

  private files(): ToolFile[] {
    return [
      {
        url: new URL(`${import.meta.env.BASE_URL}${MODEL_FILE.path}`, document.baseURI).href,
        bytes: MODEL_FILE.bytes,
        sha256: MODEL_FILE.sha256,
      },
      {
        url: new URL(wasmUrl, document.baseURI).href,
        bytes: WASM_FILE.bytes,
        sha256: WASM_FILE.sha256,
      },
    ];
  }

  /**
   * Notes a GPU run before it starts and clears the note when it answers.
   * A note still there next time means the tab died mid-run.
   */
  private async guarded<T>(run: () => Promise<T>): Promise<T> {
    writeNumber(localStorage, UNFINISHED_KEY, readNumber(localStorage, UNFINISHED_KEY) + 1);
    try {
      return await run();
    } finally {
      writeNumber(localStorage, UNFINISHED_KEY, 0);
    }
  }

  private ensureWorker(): Worker {
    clearTimeout(this.idleTimer);
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
      name: "cutout",
    });
    worker.onmessage = (event: MessageEvent<CutoutReply>) => {
      const reply = event.data;
      const call = this.calls.get(reply.id);
      if (!call) return;
      if (reply.type === "progress") {
        call.touch();
        call.onProgress?.(reply.loaded, reply.total);
        return;
      }
      this.calls.delete(reply.id);
      if (reply.type === "failed") call.reject(new CutoutError(reply.message));
      else call.resolve(reply);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      console.warn("The cutout worker stopped.", event.message);
      this.stop(new CutoutError("The cutout tool stopped."));
    };
    this.worker = worker;
    return worker;
  }

  private send(
    request: DistributiveOmit<CutoutRequest, "id">,
    options: {
      readonly signal?: AbortSignal;
      readonly stopOnAbort?: boolean;
      readonly transfer?: Transferable[];
      readonly onProgress?: (loaded: number, total: number) => void;
      readonly stallMs: number;
    },
  ): Promise<CutoutReply> {
    const { signal, stopOnAbort = false, transfer = [], onProgress, stallMs } = options;
    if (signal?.aborted) return Promise.reject(new DOMException("Stopped.", "AbortError"));
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<CutoutReply>((resolve, reject) => {
      let stall: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        clearTimeout(stall);
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        if (!this.calls.has(id)) return;
        this.calls.delete(id);
        finish();
        reject(new DOMException("Stopped.", "AbortError"));
        // A cut can't be called back from the GPU: its answer is ignored.
        if (stopOnAbort) this.stop();
      };
      const touch = () => {
        clearTimeout(stall);
        stall = setTimeout(() => {
          this.stop(new CutoutError("The cutout tool stopped responding."));
        }, stallMs);
      };
      this.calls.set(id, {
        resolve: (reply) => {
          finish();
          resolve(reply);
        },
        reject: (error) => {
          finish();
          reject(error);
        },
        onProgress,
        touch,
      });
      signal?.addEventListener("abort", onAbort);
      touch();
      worker.postMessage({ ...request, id }, transfer);
    });
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function readNumber(storage: Storage, key: string): number {
  try {
    const value = Number(storage.getItem(key) ?? 0);
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function writeNumber(storage: Storage, key: string, value: number): void {
  try {
    if (value === 0) storage.removeItem(key);
    else storage.setItem(key, String(value));
  } catch {
    // No storage (some private windows): the guard simply doesn't remember.
  }
}

let shared: CutoutTool | null = null;

/** The page's one cutout tool, kept between pieces so a second one starts instantly. */
export function cutoutTool(): CutoutTool {
  shared ??= new CutoutTool();
  return shared;
}
