import { describe, expect, it } from "vitest";
import { draftFromTags, makeItemDraft } from "../../core";
import type { ItemTags } from "../../core";
import { BackendError } from "../../data/errors";
import {
  addPieceReducer,
  canSave,
  CUTOUT_NOTES,
  INITIAL_ADD_STATE,
  newPieceItem,
  savedImage,
  savedTurns,
  showsCutout,
  shownCutout,
  taggingFailure,
  taggingImage,
  type AddPieceAction,
  type AddPieceState,
  type Cutout,
  type PreparedPhoto,
} from "./addPiece";

const PHOTO: PreparedPhoto = {
  original: new Blob(["original"], { type: "image/jpeg" }),
  display: new Blob(["display"], { type: "image/jpeg" }),
  forTagging: new Blob(["tagging"], { type: "image/jpeg" }),
  previewUrl: "blob:preview",
  width: 1200,
  height: 1600,
  cutout: null,
};

const CUTOUT: Cutout = {
  touchedUp: {
    png: new Blob(["touched up"], { type: "image/png" }),
    previewUrl: "blob:touched-up",
    width: 940,
    height: 1320,
  },
  plain: {
    png: new Blob(["as shot"], { type: "image/png" }),
    previewUrl: "blob:as-shot",
    width: 900,
    height: 1300,
  },
  forTagging: new Blob(["cutout on white"], { type: "image/jpeg" }),
  pieces: 1,
  runsOffPhoto: false,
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

const SNEAKERS: ItemTags = {
  ...TAGS,
  name: "White sneaker",
  category: "shoes",
  subcategory: "sneakers",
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

describe("Cutouts", () => {
  const cutting = [
    { type: "pick" },
    { type: "prepared", photo: PHOTO, cutout: { kind: "cutting" } },
  ] as const;

  it("cuts the piece out before the review, then tags the cutout", () => {
    const working = run(...cutting);
    expect(working.stage).toBe("cutting");
    expect(working.cutoutStep).toEqual({ kind: "cutting" });
    expect(canSave(working)).toBe(false);

    const review = addPieceReducer(working, { type: "cutoutFinished", cutout: CUTOUT, note: null });
    expect(review.stage).toBe("review");
    expect(review.tagging).toEqual({ kind: "running" });
    expect(review.photo?.cutout).toBe(CUTOUT);
    expect(review.cutoutStep).toBeNull();
    expect(showsCutout(review)).toBe(true);
    if (!review.photo) throw new Error("No photo");
    expect(taggingImage(review.photo)).toBe(CUTOUT.forTagging);
    expect(savedImage(review)).toBe(CUTOUT.touchedUp.png);
  });

  it("saves the touched-up cutout, or the original look when asked", () => {
    const review = run(...cutting, { type: "cutoutFinished", cutout: CUTOUT, note: null });
    expect(shownCutout(review)).toBe(CUTOUT.touchedUp);

    const original = addPieceReducer(review, { type: "keepOriginalLook", keep: true });
    expect(original.keepsOriginalLook).toBe(true);
    expect(shownCutout(original)).toBe(CUTOUT.plain);
    expect(savedImage(original)).toBe(CUTOUT.plain.png);

    // The background wins over either look; turning it off brings the choice back.
    const kept = addPieceReducer(original, { type: "keepBackground", keep: true });
    expect(shownCutout(kept)).toBeNull();
    expect(savedImage(kept)).toBe(PHOTO.display);
    const back = addPieceReducer(kept, { type: "keepBackground", keep: false });
    expect(savedImage(back)).toBe(CUTOUT.plain.png);

    // Without a cutout there's no look to choose.
    const photoOnly = run(...reviewing);
    expect(addPieceReducer(photoOnly, { type: "keepOriginalLook", keep: true })).toBe(photoOnly);
  });

  it("asks before the download, then counts it up", () => {
    const offered = run(
      { type: "pick" },
      {
        type: "prepared",
        photo: PHOTO,
        cutout: { kind: "offer", bytes: 119_000_000 },
      },
    );
    expect(offered.cutoutStep).toEqual({ kind: "offer", bytes: 119_000_000 });
    // Progress only counts once the download is on.
    expect(addPieceReducer(offered, { type: "cutoutProgress", loaded: 1, total: 2 })).toBe(offered);

    const accepted = addPieceReducer(offered, { type: "cutoutAccepted" });
    expect(accepted.cutoutStep).toEqual({ kind: "downloading", loaded: 0, total: 119_000_000 });
    const halfway = addPieceReducer(accepted, {
      type: "cutoutProgress",
      loaded: 60_000_000,
      total: 119_000_000,
    });
    expect(halfway.cutoutStep).toEqual({
      kind: "downloading",
      loaded: 60_000_000,
      total: 119_000_000,
    });
    expect(addPieceReducer(halfway, { type: "cutoutCutting" }).cutoutStep).toEqual({
      kind: "cutting",
    });
  });

  it("keeps the photo, and says why, when the tool decides against a cutout", () => {
    const review = run(...cutting, {
      type: "cutoutFinished",
      cutout: null,
      note: CUTOUT_NOTES.unclear,
    });
    expect(review.stage).toBe("review");
    expect(review.photo?.cutout).toBeNull();
    expect(review.cutoutNote).toBe(CUTOUT_NOTES.unclear);
    expect(showsCutout(review)).toBe(false);
    expect(savedImage(review)).toBe(PHOTO.display);
    if (!review.photo) throw new Error("No photo");
    expect(taggingImage(review.photo)).toBe(PHOTO.forTagging);
  });

  it("draws one cut-out shoe as a pair, unless you keep the background", () => {
    const tagged = run(
      ...cutting,
      { type: "cutoutFinished", cutout: CUTOUT, note: null },
      { type: "tagged", tags: SNEAKERS },
    );
    expect(tagged.draft.singleShoe).toBe(true);

    const kept = addPieceReducer(tagged, { type: "keepBackground", keep: true });
    expect(kept.keepsBackground).toBe(true);
    expect(kept.draft.singleShoe).toBe(false);
    expect(showsCutout(kept)).toBe(false);
    expect(savedImage(kept)).toBe(PHOTO.display);

    const back = addPieceReducer(kept, { type: "keepBackground", keep: false });
    expect(back.draft.singleShoe).toBe(true);
    expect(savedImage(back)).toBe(CUTOUT.touchedUp.png);

    // Two shapes are a pair already; a coat is never one shoe.
    const pair = run(
      ...cutting,
      { type: "cutoutFinished", cutout: { ...CUTOUT, pieces: 2 }, note: null },
      { type: "tagged", tags: SNEAKERS },
    );
    expect(pair.draft.singleShoe).toBe(false);
    const coat = run(
      ...cutting,
      { type: "cutoutFinished", cutout: CUTOUT, note: null },
      { type: "tagged", tags: TAGS },
    );
    expect(coat.draft.singleShoe).toBe(false);
  });

  it("stands a sideways piece up from the tags, unless you turned it yourself", () => {
    const review = run(...cutting, { type: "cutoutFinished", cutout: CUTOUT, note: null });
    // The collar is at the photo's right: three quarter turns clockwise.
    const tagged = addPieceReducer(review, { type: "tagged", tags: { ...TAGS, topEdge: "right" } });
    expect(tagged.quarterTurns).toBe(3);
    expect(savedTurns(tagged)).toBe(3);

    const byHand = run(
      ...cutting,
      { type: "cutoutFinished", cutout: CUTOUT, note: null },
      {
        type: "turn",
      },
    );
    expect(byHand.quarterTurns).toBe(1);
    const taggedLate = addPieceReducer(byHand, {
      type: "tagged",
      tags: { ...TAGS, topEdge: "right" },
    });
    expect(taggedLate.quarterTurns).toBe(1);
  });

  it("turns a quarter at a time, only a cutout, and starting over clears it", () => {
    const review = run(...cutting, { type: "cutoutFinished", cutout: CUTOUT, note: null });
    const turned = [1, 2, 3, 4].map(
      (count) =>
        Array.from({ length: count }).reduce<AddPieceState>(
          (state) => addPieceReducer(state, { type: "turn" }),
          review,
        ).quarterTurns,
    );
    expect(turned).toEqual([1, 2, 3, 0]);

    // A photo that keeps its background is saved as it is.
    const kept = addPieceReducer(addPieceReducer(review, { type: "turn" }), {
      type: "keepBackground",
      keep: true,
    });
    expect(savedTurns(kept)).toBe(0);
    expect(addPieceReducer(kept, { type: "turn" })).toBe(kept);
    const photoOnly = run(...reviewing);
    expect(addPieceReducer(photoOnly, { type: "turn" })).toBe(photoOnly);

    const over = addPieceReducer(addPieceReducer(review, { type: "turn" }), { type: "startOver" });
    expect(over.quarterTurns).toBe(0);
    expect(over.turnedByHand).toBe(false);
  });

  it("has nothing to set aside without a cutout, and drops a late cutout", () => {
    const plain = run(...reviewing);
    expect(addPieceReducer(plain, { type: "keepBackground", keep: true })).toBe(plain);
    expect(addPieceReducer(plain, { type: "cutoutFinished", cutout: CUTOUT, note: null })).toBe(
      plain,
    );
    const retaken = run(...cutting, { type: "startOver" });
    expect(retaken).toBe(INITIAL_ADD_STATE);
    expect(addPieceReducer(retaken, { type: "cutoutCutting" })).toBe(retaken);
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
  it("stores a cutout as a PNG and a photo as a JPEG, in the owner's folder", () => {
    const owner = "0C0A7000-0000-4000-8000-0000000000AA";
    const id = "0c0a7000-0000-4000-8000-000000000042";
    const ids = { id, owner, createdAt: 1_765_000_000_000 };
    const item = newPieceItem(draftFromTags(TAGS), ids, false);
    const folder = `0c0a7000-0000-4000-8000-0000000000aa/items/${id}`;
    expect(item.imagePath).toBe(`${folder}/original.jpg`);
    expect(item.cutoutPath).toBe(`${folder}/cutout.jpg`);
    expect(newPieceItem(draftFromTags(TAGS), ids, true).cutoutPath).toBe(`${folder}/cutout.png`);
    expect(item.id).toBe(id);
    expect(item.name).toBe("Navy chore coat");
    expect(item.subcategory).toBe("chore coat");
    expect(item.createdAt).toBe(1_765_000_000_000);
  });
});
