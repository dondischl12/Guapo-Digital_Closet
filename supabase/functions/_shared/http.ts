/** Small, consistent JSON responses for every Edge Function. */

export type ErrorCode =
  | "method_not_allowed"
  | "unsupported_media_type"
  | "payload_too_large"
  | "invalid_request"
  | "daily_limit"
  | "daily_limit_everyone"
  | "quota_unavailable"
  | "rate_limited"
  | "model_unavailable"
  | "model_timeout"
  | "client_closed_request"
  | "image_rejected"
  | "request_rejected"
  | "not_an_outfit"
  | "invalid_model_output"
  | "server_misconfigured"
  | "internal";

export interface ErrorBody {
  readonly error: { readonly code: ErrorCode; readonly message: string };
  readonly request_id: string;
}

export function json(body: unknown, init: ResponseInit & { requestId: string }): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("x-request-id", init.requestId);
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

export function errorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  requestId: string,
  headers?: HeadersInit,
): Response {
  const body: ErrorBody = { error: { code, message }, request_id: requestId };
  return json(body, { status, requestId, headers });
}
