import { draftFromTags, itemFolder, makeItemDraft, makeItemFromDraft } from "../../core";
import type { EpochMs, Item, ItemDraft, ItemTags, Uuid } from "../../core";
import { BackendError, userMessage } from "../../data/errors";

// Photo → AI tags → your edits → saved piece: the state of the Add a piece
// flow as a plain reducer, a port of the iOS AddItemModel. The component
// runs the side effects (decoding, the tag request, the upload) and reports
// back here; everything this file decides is testable without a browser.

/** One picked photo, re-encoded in the browser (no EXIF, upright). */
export interface PreparedPhoto {
  /** ≤ 1600 px: the item's image. */
  readonly original: Blob;
  /** ≤ 1024 px: the item's "cutout" (the website has no background removal). */
  readonly display: Blob;
  /** ≤ 768 px on white: sent to the tagger, never stored. */
  readonly forTagging: Blob;
  /** An object URL of `display`, for the review stage. */
  readonly previewUrl: string;
  readonly width: number;
  readonly height: number;
}

export type Tagging =
  | { readonly kind: "running" }
  /** Filled in from the photo. */
  | { readonly kind: "done" }
  /** "Fill in myself": the form starts blank, with nothing to explain. */
  | { readonly kind: "manual" }
  | { readonly kind: "failed"; readonly message: string; readonly canRetry: boolean };

export type AddStage = "choosing" | "preparing" | "review" | "saving";

export interface AddPieceState {
  readonly stage: AddStage;
  readonly tagging: Tagging;
  readonly photo: PreparedPhoto | null;
  readonly draft: ItemDraft;
  /** What the tagger said, saved with the item for later comparison. */
  readonly aiTags: ItemTags | null;
  /** Why the last photo or save didn't work: one sentence. */
  readonly problem: string | null;
  /** Validation messages appear only after the first save attempt. */
  readonly triedToSave: boolean;
}

export const INITIAL_ADD_STATE: AddPieceState = {
  stage: "choosing",
  tagging: { kind: "running" },
  photo: null,
  draft: makeItemDraft(),
  aiTags: null,
  problem: null,
  triedToSave: false,
};

export type AddPieceAction =
  | { readonly type: "pick" }
  | { readonly type: "prepared"; readonly photo: PreparedPhoto }
  | { readonly type: "prepareFailed"; readonly message: string }
  | { readonly type: "tagged"; readonly tags: ItemTags }
  | { readonly type: "tagFailed"; readonly message: string; readonly canRetry: boolean }
  | { readonly type: "tagManually" }
  | { readonly type: "retryTagging" }
  | { readonly type: "edit"; readonly draft: ItemDraft }
  | { readonly type: "saveAttempted" }
  | { readonly type: "saveStarted" }
  | { readonly type: "saveFailed"; readonly message: string }
  | { readonly type: "startOver" };

export function addPieceReducer(state: AddPieceState, action: AddPieceAction): AddPieceState {
  switch (action.type) {
    case "pick":
      return { ...INITIAL_ADD_STATE, stage: "preparing" };
    case "prepared":
      if (state.stage !== "preparing") return state;
      return { ...INITIAL_ADD_STATE, stage: "review", photo: action.photo };
    case "prepareFailed":
      if (state.stage !== "preparing") return state;
      return { ...INITIAL_ADD_STATE, problem: action.message };
    case "tagged":
      // A late answer after "Fill in myself" or a retake isn't news.
      if (state.stage !== "review" || state.tagging.kind !== "running") return state;
      return {
        ...state,
        tagging: { kind: "done" },
        aiTags: action.tags,
        draft: draftFromTags(action.tags),
      };
    case "tagFailed":
      if (state.stage !== "review" || state.tagging.kind !== "running") return state;
      return {
        ...state,
        tagging: { kind: "failed", message: action.message, canRetry: action.canRetry },
      };
    case "tagManually":
      if (state.stage !== "review" || state.tagging.kind !== "running") return state;
      return { ...state, tagging: { kind: "manual" } };
    case "retryTagging":
      if (state.stage !== "review" || state.tagging.kind !== "failed") return state;
      return { ...state, tagging: { kind: "running" } };
    case "edit":
      if (state.stage !== "review") return state;
      return { ...state, draft: action.draft };
    case "saveAttempted":
      return state.triedToSave ? state : { ...state, triedToSave: true };
    case "saveStarted":
      if (!canSave(state)) return state;
      return { ...state, stage: "saving", problem: null };
    case "saveFailed":
      if (state.stage !== "saving") return state;
      return { ...state, stage: "review", problem: action.message };
    case "startOver":
      return INITIAL_ADD_STATE;
  }
}

/** Saving needs a photo, a finished (or abandoned) tagging pass, and nothing in flight. */
export function canSave(state: AddPieceState): boolean {
  return state.stage === "review" && state.photo !== null && state.tagging.kind !== "running";
}

// MARK: Tagging failures

const FILL_IN = "You can fill it in yourself.";

/**
 * One sentence for a failed tagging pass, said once, and whether asking
 * again could help. Decided by the functions' stable codes, never by their
 * wording. Some server messages already end by offering to fill the tags in
 * by hand (the daily limit's, an unusable answer's); those are shown as is.
 */
export function taggingFailure(error: unknown): { message: string; canRetry: boolean } {
  if (error instanceof BackendError && error.failure.kind === "edgeFunction") {
    const { code, message, status } = error.failure;
    switch (code) {
      case "daily_limit":
        return { message, canRetry: false };
      case "invalid_model_output":
        return { message, canRetry: true };
      case "daily_limit_everyone":
      case "image_rejected":
      case "request_rejected":
      case "not_an_outfit":
      case "payload_too_large":
      case "unsupported_media_type":
      case "invalid_request":
        return { message: `${message} ${FILL_IN}`, canRetry: false };
      case "client_timeout":
        // The site gave up waiting; the message it carries names the stylist.
        return { message: `Reading the photo took too long. ${FILL_IN}`, canRetry: true };
      default:
        return { message: `${message} ${FILL_IN}`, canRetry: status >= 500 || status === 429 };
    }
  }
  const { message, retryable } = userMessage(error, "read the details");
  return { message: `${message} ${FILL_IN}`, canRetry: retryable };
}

// MARK: Saving

/**
 * The new piece's row. The website keeps the photo's background, so the
 * "cutout" is a ≤ 1024 px JPEG beside the original, not the iPhone app's PNG.
 */
export function newPieceItem(
  draft: ItemDraft,
  ids: { readonly id: Uuid; readonly owner: Uuid; readonly createdAt: EpochMs },
): Item {
  const item = makeItemFromDraft(draft, ids);
  return { ...item, cutoutPath: `${itemFolder(ids.owner, ids.id)}/cutout.jpg` };
}
