import {
  draftFromTags,
  itemFolder,
  makeItemDraft,
  makeItemFromDraft,
  quarterTurnsToUpright,
} from "../../core";
import type { EpochMs, Item, ItemDraft, ItemTags, Uuid } from "../../core";
import { BackendError, userMessage } from "../../data/errors";

// Photo → cutout → AI tags → your edits → saved piece: the state of the Add
// a piece flow as a plain reducer, a port of the iOS AddItemModel. The
// component runs the side effects (decoding, the cutout, the tag request,
// the upload) and reports back here; everything this file decides is
// testable without a browser.

/** One picked photo, re-encoded in the browser (no EXIF, upright). */
export interface PreparedPhoto {
  /** ≤ 1600 px: the item's image. */
  readonly original: Blob;
  /** ≤ 1024 px JPEG: what the piece shows when it keeps its background. */
  readonly display: Blob;
  /** ≤ 768 px on white: sent to the tagger when there's no cutout, never stored. */
  readonly forTagging: Blob;
  /** An object URL of `display`, for the review stage. */
  readonly previewUrl: string;
  readonly width: number;
  readonly height: number;
  /** The piece lifted off its background, where this browser could; null keeps the photo. */
  readonly cutout: Cutout | null;
}

/** A piece cut out on the device, as the iPhone app makes them. */
export interface Cutout {
  /** The catalog version: straightened and touched up. Shown and saved by default. */
  readonly touchedUp: CutoutImage;
  /** The cutout as shot: "Original look". */
  readonly plain: CutoutImage;
  /** The catalog version on white, ≤ 768 px JPEG: sent to the tagger, never stored. */
  readonly forTagging: Blob;
  /** Separate shapes in it: one shoe on its own is drawn as a pair. */
  readonly pieces: number;
  /** The piece runs off the photo's edge, so part of it is missing: worth a retake. */
  readonly runsOffPhoto: boolean;
}

/** One version of a cutout. */
export interface CutoutImage {
  /** Transparent PNG cropped to the piece, ≤ 1400 px: the piece's image. */
  readonly png: Blob;
  /** An object URL of `png`, for the review stage. */
  readonly previewUrl: string;
  readonly width: number;
  readonly height: number;
}

/** Why a piece keeps its background after the tool ran: one or two sentences. */
export const CUTOUT_NOTES = {
  unclear:
    "Couldn't lift it cleanly off the background, so the photo keeps it. A plain backdrop that contrasts with the piece helps.",
  download:
    "Couldn't download the cutout tool, so the photo keeps its background. It'll try again with the next piece.",
  failed: "The cutout didn't work this time, so the photo keeps its background.",
} as const;

/** Between the photo and the review, while the cutout is made. */
export type CutoutStep =
  /** The tool isn't on this device yet: asks before a download this big. */
  | { readonly kind: "offer"; readonly bytes: number }
  | { readonly kind: "downloading"; readonly loaded: number; readonly total: number }
  | { readonly kind: "cutting" };

export type Tagging =
  | { readonly kind: "running" }
  /** Filled in from the photo. */
  | { readonly kind: "done" }
  /** "Fill in myself": the form starts blank, with nothing to explain. */
  | { readonly kind: "manual" }
  | { readonly kind: "failed"; readonly message: string; readonly canRetry: boolean };

export type AddStage = "choosing" | "preparing" | "cutting" | "review" | "saving";

export interface AddPieceState {
  readonly stage: AddStage;
  readonly tagging: Tagging;
  readonly photo: PreparedPhoto | null;
  /** While the stage is "cutting": where the cutout is. */
  readonly cutoutStep: CutoutStep | null;
  /** "Keep the background": the cutout is set aside and the photo is saved instead. */
  readonly keepsBackground: boolean;
  /** "Original look": the cutout as shot is saved, not the touched-up one. */
  readonly keepsOriginalLook: boolean;
  /**
   * Clockwise quarter turns the shown cutout gets, on screen and when saved:
   * from the tagger's reading of which edge is up, or from Rotate.
   */
  readonly quarterTurns: number;
  /** Rotate was used, so the tagger's reading no longer applies. */
  readonly turnedByHand: boolean;
  /** Why there's no cutout, when the tool ran and decided against one. */
  readonly cutoutNote: string | null;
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
  cutoutStep: null,
  keepsBackground: false,
  keepsOriginalLook: false,
  quarterTurns: 0,
  turnedByHand: false,
  cutoutNote: null,
  draft: makeItemDraft(),
  aiTags: null,
  problem: null,
  triedToSave: false,
};

export type AddPieceAction =
  | { readonly type: "pick" }
  /** With a cutout step, the cutout comes next; without one, the review. */
  | { readonly type: "prepared"; readonly photo: PreparedPhoto; readonly cutout?: CutoutStep }
  | { readonly type: "prepareFailed"; readonly message: string }
  | { readonly type: "cutoutAccepted" }
  | { readonly type: "cutoutProgress"; readonly loaded: number; readonly total: number }
  | { readonly type: "cutoutCutting" }
  /** The cutout is made, or not (with a note when the tool said why). */
  | {
      readonly type: "cutoutFinished";
      readonly cutout: Cutout | null;
      readonly note: string | null;
    }
  | { readonly type: "keepBackground"; readonly keep: boolean }
  | { readonly type: "keepOriginalLook"; readonly keep: boolean }
  /** Rotate: a quarter turn clockwise. */
  | { readonly type: "turn" }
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
      return action.cutout
        ? { ...INITIAL_ADD_STATE, stage: "cutting", photo: action.photo, cutoutStep: action.cutout }
        : { ...INITIAL_ADD_STATE, stage: "review", photo: action.photo };
    case "prepareFailed":
      if (state.stage !== "preparing") return state;
      return { ...INITIAL_ADD_STATE, problem: action.message };
    case "cutoutAccepted":
      if (state.cutoutStep?.kind !== "offer") return state;
      return {
        ...state,
        cutoutStep: { kind: "downloading", loaded: 0, total: state.cutoutStep.bytes },
      };
    case "cutoutProgress":
      if (state.cutoutStep?.kind !== "downloading") return state;
      return {
        ...state,
        cutoutStep: { kind: "downloading", loaded: action.loaded, total: action.total },
      };
    case "cutoutCutting":
      if (state.stage !== "cutting") return state;
      return { ...state, cutoutStep: { kind: "cutting" } };
    case "cutoutFinished":
      if (state.stage !== "cutting" || !state.photo) return state;
      return {
        ...state,
        stage: "review",
        photo: { ...state.photo, cutout: action.cutout },
        cutoutStep: null,
        cutoutNote: action.cutout ? null : action.note,
      };
    case "keepBackground": {
      if (state.stage !== "review" || !state.photo?.cutout) return state;
      // Only a cutout of one shoe is drawn as a pair; a photo is drawn as it is.
      const singleShoe = !action.keep && state.photo.cutout.pieces === 1;
      return {
        ...state,
        keepsBackground: action.keep,
        draft: { ...state.draft, singleShoe: state.draft.category === "shoes" && singleShoe },
      };
    }
    case "keepOriginalLook":
      if (state.stage !== "review" || !state.photo?.cutout) return state;
      return { ...state, keepsOriginalLook: action.keep };
    case "turn":
      if (state.stage !== "review" || !showsCutout(state)) return state;
      return { ...state, quarterTurns: (state.quarterTurns + 1) % 4, turnedByHand: true };
    case "tagged":
      // A late answer after "Fill in myself" or a retake isn't news.
      if (state.stage !== "review" || state.tagging.kind !== "running") return state;
      return {
        ...state,
        tagging: { kind: "done" },
        aiTags: action.tags,
        quarterTurns:
          state.turnedByHand || !action.tags.topEdge
            ? state.quarterTurns
            : quarterTurnsToUpright(action.tags.topEdge),
        draft: draftFromTags(action.tags, showsCutout(state) && state.photo?.cutout?.pieces === 1),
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

/** Whether the piece will be saved (and is shown) as its cutout rather than its photo. */
export function showsCutout(state: AddPieceState): boolean {
  return (state.photo?.cutout ?? null) !== null && !state.keepsBackground;
}

/** The cutout as it will be saved (and is shown): touched up, or as shot; null for the photo. */
export function shownCutout(state: AddPieceState): CutoutImage | null {
  const cutout = showsCutout(state) ? state.photo?.cutout : null;
  if (!cutout) return null;
  return state.keepsOriginalLook ? cutout.plain : cutout.touchedUp;
}

/** What the tagger reads: the cutout on white when there is one (fewer distractions). */
export function taggingImage(photo: PreparedPhoto): Blob {
  return photo.cutout?.forTagging ?? photo.forTagging;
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
 * The new piece's row. A cutout is stored as a transparent PNG, as the
 * iPhone app stores them; a piece that keeps its background, as a ≤ 1024 px
 * JPEG. The extension is how every client tells the two apart.
 */
export function newPieceItem(
  draft: ItemDraft,
  ids: { readonly id: Uuid; readonly owner: Uuid; readonly createdAt: EpochMs },
  isCutout: boolean,
): Item {
  const item = makeItemFromDraft(draft, ids);
  const file = isCutout ? "cutout.png" : "cutout.jpg";
  return { ...item, cutoutPath: `${itemFolder(ids.owner, ids.id)}/${file}` };
}

/** Quarter turns the saved image gets: the shown cutout's; a photo is saved as it is. */
export function savedTurns(state: AddPieceState): number {
  return showsCutout(state) ? state.quarterTurns : 0;
}

/** The piece's image as it will be saved, before savedTurns: the cutout PNG, or the photo. */
export function savedImage(state: AddPieceState): Blob | null {
  const photo = state.photo;
  if (!photo) return null;
  return shownCutout(state)?.png ?? photo.display;
}
