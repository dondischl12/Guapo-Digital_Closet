import { BackendError, userMessage } from "../../data/errors";
import { PhotoError } from "../../data/photos";

/**
 * The way forward a failed photo check offers:
 * - retry: the same photo again (offline, a server hiccup, the model timing out)
 * - newPhoto: this photo can't be read or was refused; another one might work
 * - later: nothing on this screen helps today (the daily limit, signed out)
 */
export type ProblemNext = "retry" | "newPhoto" | "later";

export interface StylistProblem {
  /** One sentence that says what happened. */
  readonly message: string;
  readonly next: ProblemNext;
}

/** Edge Function codes that are about the photo itself. */
const PHOTO_CODES = new Set([
  "not_an_outfit",
  "image_rejected",
  "request_rejected",
  "payload_too_large",
  "unsupported_media_type",
]);

/** Edge Function codes that trying again today won't fix. */
const LATER_CODES = new Set(["daily_limit", "daily_limit_everyone"]);

/**
 * A failed mirror check or inspo match as one sentence and a next step.
 * `action` is a verb phrase: "check this fit", "match that photo".
 * The functions' own messages are already written for people
 * ("You've used today's 10 mirror checks. More in 5 hours."), so they're
 * shown as they are.
 */
export function stylistProblem(error: unknown, action: string): StylistProblem {
  if (error instanceof PhotoError) return { message: error.message, next: "newPhoto" };
  const { message, retryable } = userMessage(error, action);
  if (error instanceof BackendError) {
    const { failure } = error;
    if (failure.kind === "notSignedIn") return { message, next: "later" };
    if (failure.kind === "edgeFunction") {
      if (LATER_CODES.has(failure.code)) return { message, next: "later" };
      if (PHOTO_CODES.has(failure.code)) return { message, next: "newPhoto" };
    }
  }
  return { message, next: retryable ? "retry" : "newPhoto" };
}
