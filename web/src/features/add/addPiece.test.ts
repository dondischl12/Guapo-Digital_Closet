import { describe, expect, it } from "vitest";
import { draftFromTags, makeItemDraft } from "../../core";
import type { ItemTags } from "../../core";
import { BackendError } from "../../data/errors";
import {
  addPieceReducer,
  canSave,
  INITIAL_ADD_STATE,
  newPieceItem,
  taggingFailure,
  type AddPieceAction,
  type AddPieceState,
  type PreparedPhoto,
} from "./addPiece";

const PHOTO: PreparedPhoto = {
  original: new Blob(["original"], { type: "image/jpeg" }),
  display: new Blob(["display"], { type: "image/jpeg" }),
  forTagging: new Blob(["tagging"], { type: "image/jpeg" }),
  previewUrl: "blob:preview",
  width: 1200,
  height: 1600,
};

const TAGS: ItemTags = {
  name: "Navy chore coat",
  category: "outerwear",
  subcategory: "chore coat",
  colors: ["navy"],
  pattern: "solid",
  formality: 2,
  seasons: ["fall", "spring"],
  warmth: 3,
  fit: "regular",
  vibes: ["workwear"],
  fabric: "cotton canvas",
  brand: null,
};

function run(...actions: AddPieceAction[]): AddPieceState {
  return actions.reduce(addPieceReducer, INITIAL_ADD_STATE);
}

const reviewing = [{ type: "pick" }, { type: "prepared", photo: PHOTO }] as const;

function edgeError(status: number, code: string, message: string): BackendError {
  return new BackendError({ kind: "edgeFunction", status, code, message });
}

describe("Add a piece", () => {
  it("reads the photo, then tags it, then fills the form from the tags", () => {
    expect(run({ type: "pick" }).stage).toBe("preparing");
    const tagging = run(...reviewing);
    expect(tagging.stage).toBe("review");
    expect(tagging.tagging).toEqual({ kind: "running" });
    expect(canSave(tagging)).toBe(false);

    const tagged = addPieceReducer(tagging, { type: "tagged", tags: TAGS });
    expect(tagged.tagging).toEqual({ kind: "done" });
    expect(tagged.draft).toEqual(draftFromTags(TAGS));
    expect(tagged.aiTags).toBe(TAGS);
    expect(canSave(tagged)).toBe(true);
  });

  it("says why a photo couldn't be read and goes back to choosing", () => {
    const state = run({ type: "pick" }, { type: "prepareFailed", message: "That file is empty." });
    expect(state.stage).toBe("choosing");
    expect(state.problem).toBe("That file is empty.");
    expect(run({ type: "pick" }).problem).toBeNull();
  });

  it("starts blank when you fill it in yourself, and ignores a late answer", () => {
    const manual = run(...reviewing, { type: "tagManually" });
    expect(manual.tagging).toEqual({ kind: "manual" });
    expect(manual.draft).toEqual(makeItemDraft());
    expect(canSave(manual)).toBe(true);
    const late = addPieceReducer(manual, { type: "tagged", tags: TAGS });
    expect(late).toBe(manual);
  });

  it("keeps the photo when tagging fails, and can try again", () => {
    const failed = run(...reviewing, {
      type: "tagFailed",
      message: "The tagger took too long. Try again. You can fill it in yourself.",
      canRetry: true,
    });
    expect(failed.tagging.kind).toBe("failed");
    expect(failed.photo).toBe(PHOTO);
    expect(failed.draft).toEqual(makeItemDraft());
    expect(canSave(failed)).toBe(true);

    const retrying = addPieceReducer(failed, { type: "retryTagging" });
    expect(retrying.tagging).toEqual({ kind: "running" });
    // Retrying only follows a failure.
    expect(addPieceReducer(retrying, { type: "retryTagging" })).toBe(retrying);
  });

  it("ignores answers that arrive after a retake", () => {
    const retaken = run(...reviewing, { type: "startOver" });
    expect(retaken).toBe(INITIAL_ADD_STATE);
    expect(addPieceReducer(retaken, { type: "tagged", tags: TAGS })).toBe(retaken);
    expect(addPieceReducer(retaken, { type: "tagFailed", message: "x", canRetry: true })).toBe(
      retaken,
    );
    // A photo that finishes reading after the flow moved on is dropped too.
    expect(addPieceReducer(retaken, { type: "prepared", photo: PHOTO })).toBe(retaken);
  });

  it("saves once tagging is settled, and says why a save failed", () => {
    const tagging = run(...reviewing);
    expect(addPieceReducer(tagging, { type: "saveStarted" })).toBe(tagging);

    const ready = addPieceReducer(tagging, { type: "tagged", tags: TAGS });
    const saving = addPieceReducer(addPieceReducer(ready, { type: "saveAttempted" }), {
      type: "saveStarted",
    });
    expect(saving.stage).toBe("saving");
    expect(saving.triedToSave).toBe(true);
    // The form can't change underneath an upload.
    expect(addPieceReducer(saving, { type: "edit", draft: makeItemDraft() })).toBe(saving);

    const failed = addPieceReducer(saving, {
      type: "saveFailed",
      message: "Your closet is full: 500 pieces. Remove a few to add more.",
    });
    expect(failed.stage).toBe("review");
    expect(failed.problem).toBe("Your closet is full: 500 pieces. Remove a few to add more.");
    expect(failed.draft).toEqual(ready.draft);
    expect(addPieceReducer(failed, { type: "saveStarted" }).problem).toBeNull();
  });
});

describe("Tagging failures", () => {
  const FILL_IN = "You can fill it in yourself.";

  it("shows the daily limit as the server wrote it, once, with no retry", () => {
    const message =
      "You've used today's 60 AI tags. More in 5 hours. You can still add pieces and fill in the tags yourself.";
    expect(taggingFailure(edgeError(429, "daily_limit", message))).toEqual({
      message,
      canRetry: false,
    });
    expect(
      taggingFailure(
        edgeError(
          429,
          "daily_limit_everyone",
          "Guapo's AI has reached today's limit for everyone. It's back in 5 hours.",
        ),
      ),
    ).toEqual({
      message: `Guapo's AI has reached today's limit for everyone. It's back in 5 hours. ${FILL_IN}`,
      canRetry: false,
    });
  });

  it("offers a retry only when asking again could help", () => {
    const unusable = "The tagger's answer was unusable. Try again, or fill the tags in by hand.";
    expect(taggingFailure(edgeError(502, "invalid_model_output", unusable))).toEqual({
      message: unusable,
      canRetry: true,
    });
    expect(
      taggingFailure(edgeError(504, "model_timeout", "The tagger took too long. Try again.")),
    ).toEqual({
      message: `The tagger took too long. Try again. ${FILL_IN}`,
      canRetry: true,
    });
    expect(
      taggingFailure(
        edgeError(
          429,
          "rate_limited",
          "The tagger's free quota is exhausted for now. Try again shortly.",
        ),
      ).canRetry,
    ).toBe(true);
    expect(
      taggingFailure(
        edgeError(503, "quota_unavailable", "Tagging is unavailable right now. Try again shortly."),
      ).canRetry,
    ).toBe(true);
    expect(
      taggingFailure(edgeError(422, "image_rejected", "The tagger refused this image.")),
    ).toEqual({
      message: `The tagger refused this image. ${FILL_IN}`,
      canRetry: false,
    });
    expect(
      taggingFailure(edgeError(422, "not_an_outfit", "No garment in this photo.")).canRetry,
    ).toBe(false);
  });

  it("words the site's own timeout for tagging, not styling", () => {
    expect(
      taggingFailure(edgeError(504, "client_timeout", "The stylist took too long. Try again.")),
    ).toEqual({
      message: `Reading the photo took too long. ${FILL_IN}`,
      canRetry: true,
    });
  });

  it("explains other failures in the app's words", () => {
    expect(taggingFailure(new BackendError({ kind: "offline" }))).toEqual({
      message: `You're offline. Couldn't read the details. ${FILL_IN}`,
      canRetry: true,
    });
    expect(taggingFailure(new Error("boom"))).toEqual({
      message: `Something went wrong. Couldn't read the details. ${FILL_IN}`,
      canRetry: true,
    });
    expect(taggingFailure(new BackendError({ kind: "notSignedIn" })).canRetry).toBe(false);
  });
});

describe("New piece", () => {
  it("stores the website's JPEG display image as the cutout, in the owner's folder", () => {
    const owner = "0C0A7000-0000-4000-8000-0000000000AA";
    const id = "0c0a7000-0000-4000-8000-000000000042";
    const item = newPieceItem(draftFromTags(TAGS), { id, owner, createdAt: 1_765_000_000_000 });
    const folder = `0c0a7000-0000-4000-8000-0000000000aa/items/${id}`;
    expect(item.imagePath).toBe(`${folder}/original.jpg`);
    expect(item.cutoutPath).toBe(`${folder}/cutout.jpg`);
    expect(item.id).toBe(id);
    expect(item.name).toBe("Navy chore coat");
    expect(item.subcategory).toBe("chore coat");
    expect(item.createdAt).toBe(1_765_000_000_000);
  });
});
