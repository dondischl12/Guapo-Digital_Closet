/**
 * Every failure the screens can meet, as one closed set. SDK and network
 * errors are translated here by stable codes (Auth error_code, PostgREST
 * SQLSTATE, HTTP status), never by message text, and the screens turn them
 * into one plain sentence with userMessage(). Mirrors the iOS app's
 * BackendError and UserFacingError.
 */
export type BackendFailure =
  | { readonly kind: "offline" }
  | { readonly kind: "notSignedIn" }
  | { readonly kind: "notFound" }
  | { readonly kind: "invalidCode" }
  | { readonly kind: "signUpsClosed" }
  | { readonly kind: "rateLimited"; readonly retryAfterSeconds: number | null }
  | { readonly kind: "closetFull" }
  | { readonly kind: "storageFull" }
  | {
      readonly kind: "edgeFunction";
      readonly status: number;
      readonly code: string;
      readonly message: string;
    }
  | { readonly kind: "server"; readonly detail: string };

export class BackendError extends Error {
  constructor(readonly failure: BackendFailure) {
    super(failure.kind === "server" ? failure.detail : failure.kind);
    this.name = "BackendError";
  }
}

/** The user dismissed or cancelled; screens ignore it. */
export function isCancellation(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** GoTrue's resend cooldown: "For security purposes, you can only request this after 42 seconds." */
export function retryAfterSeconds(message: string): number | null {
  const match = /after (\d+) seconds?/.exec(message);
  return match?.[1] ? Number(match[1]) : null;
}

interface AuthLike {
  readonly code?: string;
  readonly status?: number;
  readonly message: string;
}

/** Auth API errors by their stable error_code. */
export function fromAuthError(error: AuthLike): BackendError {
  switch (error.code) {
    case "otp_expired":
    case "invalid_credentials":
    case "flow_state_expired":
    case "flow_state_not_found":
      return new BackendError({ kind: "invalidCode" });
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return new BackendError({
        kind: "rateLimited",
        retryAfterSeconds: retryAfterSeconds(error.message),
      });
    case "otp_disabled":
    case "signup_disabled":
    case "user_not_found":
      return new BackendError({ kind: "signUpsClosed" });
    case "session_not_found":
    case "session_expired":
    case "refresh_token_not_found":
      return new BackendError({ kind: "notSignedIn" });
    default:
      if (error.status === 429) {
        return new BackendError({
          kind: "rateLimited",
          retryAfterSeconds: retryAfterSeconds(error.message),
        });
      }
      if (error.status === 0 || error.code === "network_error")
        return new BackendError({ kind: "offline" });
      return new BackendError({
        kind: "server",
        detail: `auth ${error.code ?? "?"}: ${error.message}`,
      });
  }
}

/** PostgREST errors by SQLSTATE or PostgREST code. */
export function fromPostgrestError(error: {
  readonly code?: string;
  readonly message: string;
}): BackendError {
  switch (error.code) {
    case "PGRST116":
      return new BackendError({ kind: "notFound" });
    case "PGRST301":
    case "PGRST303":
    case "42501":
      return new BackendError({ kind: "notSignedIn" });
    case "54000": // enforce_closet_size
      return new BackendError({ kind: "closetFull" });
    default:
      return new BackendError({
        kind: "server",
        detail: `postgrest ${error.code ?? "?"}: ${error.message}`,
      });
  }
}

/** Storage errors by HTTP status. A refused upload is the 250 MB folder limit. */
export function fromStorageError(error: {
  readonly statusCode?: string | number;
  readonly message: string;
}): BackendError {
  const status = String(error.statusCode ?? "");
  if (status === "404") return new BackendError({ kind: "notFound" });
  if (status === "403" || /row-level security/i.test(error.message)) {
    return new BackendError({ kind: "storageFull" });
  }
  return new BackendError({ kind: "server", detail: `storage ${status}: ${error.message}` });
}

/** fetch() rejects with a TypeError when the network is down. */
export function fromNetworkError(error: unknown): unknown {
  if (isCancellation(error)) return error;
  if (error instanceof TypeError) return new BackendError({ kind: "offline" });
  return error;
}

export interface UserFacingError {
  readonly message: string;
  /** False when trying again can't help ("that code didn't work"). */
  readonly retryable: boolean;
}

function seconds(n: number): string {
  return n === 1 ? "a second" : `${n} seconds`;
}

/**
 * One sentence that names what failed. `action` is a verb phrase:
 * "save your changes", "add this piece".
 */
export function userMessage(error: unknown, action: string): UserFacingError {
  if (!(error instanceof BackendError)) {
    if (error instanceof TypeError)
      return { message: `You're offline. Couldn't ${action}.`, retryable: true };
    return { message: `Something went wrong. Couldn't ${action}.`, retryable: true };
  }
  const failure = error.failure;
  switch (failure.kind) {
    case "offline":
      return { message: `You're offline. Couldn't ${action}.`, retryable: true };
    case "notSignedIn":
      return { message: `You've been signed out. Sign in again to ${action}.`, retryable: false };
    case "notFound":
      return { message: "That piece no longer exists.", retryable: false };
    case "invalidCode":
      return {
        message: "That code didn't work. Check the latest email, or send a new one.",
        retryable: false,
      };
    case "signUpsClosed":
      return { message: "New accounts are closed right now.", retryable: false };
    case "rateLimited":
      return failure.retryAfterSeconds && failure.retryAfterSeconds > 0
        ? {
            message: `Too many tries. You can try again in ${seconds(failure.retryAfterSeconds)}.`,
            retryable: true,
          }
        : { message: "Too many tries. Give it a minute, then try again.", retryable: true };
    case "closetFull":
      return {
        message: "Your closet is full: 500 pieces. Remove a few to add more.",
        retryable: false,
      };
    case "storageFull":
      return {
        message: "Your photos have reached 250 MB. Remove a few pieces to add more.",
        retryable: false,
      };
    case "edgeFunction":
      return {
        message: failure.message,
        retryable: failure.status >= 500 || failure.status === 429,
      };
    case "server":
      return { message: `The server had a problem. Couldn't ${action}.`, retryable: true };
  }
}
