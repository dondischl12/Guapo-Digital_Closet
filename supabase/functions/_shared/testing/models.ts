/** Test doubles for VisionModel, shared by every function's handler tests. */
import { assert } from "@std/assert";
import {
  ModelError,
  type StructuredRequest,
  type StructuredResponse,
  type VisionModel,
} from "../llm/index.ts";

/** A scripted answer: raw model text, or the error the provider call fails with. */
export type Step = string | ModelError;

/** A model that replays scripted answers and records every request. */
export class ScriptedModel implements VisionModel {
  readonly id = "scripted";
  readonly requests: StructuredRequest[] = [];
  #steps: Step[];
  #onCall: () => void;

  /** `onCall` runs during each call: advance a fake clock, abort the client… */
  constructor(steps: Step[], onCall: () => void = () => {}) {
    this.#steps = [...steps];
    this.#onCall = onCall;
  }

  generateStructured(request: StructuredRequest): Promise<StructuredResponse> {
    this.requests.push(request);
    this.#onCall();
    const step = this.#steps.shift();
    if (step === undefined) throw new Error("ScriptedModel ran out of steps");
    if (step instanceof ModelError) return Promise.reject(step);
    return Promise.resolve({ text: step, model: "scripted-1" });
  }
}

/** A model that never answers: it fails only when its call's signal aborts, as a provider would. */
export class StalledModel implements VisionModel {
  readonly id = "stalled";
  readonly requests: StructuredRequest[] = [];

  generateStructured(request: StructuredRequest): Promise<StructuredResponse> {
    this.requests.push(request);
    const signal = request.signal;
    assert(signal, "the handler passes every call a signal");
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        const timedOut = signal.reason instanceof DOMException &&
          signal.reason.name === "TimeoutError";
        reject(new ModelError(timedOut ? "timeout" : "cancelled", "aborted"));
      }, { once: true });
    });
  }
}

/** A JSON POST to a function, the way the app sends one. */
export function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal,
  });
}
