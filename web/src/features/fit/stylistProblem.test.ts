import { describe, expect, it } from "vitest";
import { BackendError } from "../../data/errors";
import { PhotoError } from "../../data/photos";
import { stylistProblem } from "./stylistProblem";

function edge(status: number, code: string, message: string): BackendError {
  return new BackendError({ kind: "edgeFunction", status, code, message });
}

describe("stylistProblem", () => {
  it("shows a photo problem as it is and asks for another photo", () => {
    expect(stylistProblem(new PhotoError("That file is empty."), "check this fit")).toEqual({
      message: "That file is empty.",
      next: "newPhoto",
    });
  });

  it("passes the function's own words through for the daily limit, with nothing to retry today", () => {
    const message = "You've used today's 10 mirror checks. More in 5 hours.";
    expect(stylistProblem(edge(429, "daily_limit", message), "check this fit")).toEqual({
      message,
      next: "later",
    });
    expect(stylistProblem(edge(429, "daily_limit_everyone", "Back tomorrow."), "x").next).toBe(
      "later",
    );
  });

  it("asks for another photo when this one shows no outfit or was refused", () => {
    const message = "That photo doesn't show an outfit to check. Try a full-length mirror photo.";
    expect(stylistProblem(edge(422, "not_an_outfit", message), "check this fit")).toEqual({
      message,
      next: "newPhoto",
    });
    expect(stylistProblem(edge(422, "image_rejected", "Refused."), "x").next).toBe("newPhoto");
  });

  it("offers a retry for hiccups that can pass", () => {
    expect(stylistProblem(edge(504, "model_timeout", "Took too long."), "x").next).toBe("retry");
    expect(stylistProblem(edge(503, "quota_unavailable", "Unavailable."), "x").next).toBe("retry");
    expect(stylistProblem(new BackendError({ kind: "offline" }), "check this fit")).toEqual({
      message: "You're offline. Couldn't check this fit.",
      next: "retry",
    });
    expect(stylistProblem(new Error("boom"), "match that photo")).toEqual({
      message: "Something went wrong. Couldn't match that photo.",
      next: "retry",
    });
  });

  it("doesn't offer the same request again when the server says it's wrong", () => {
    expect(stylistProblem(edge(400, "invalid_request", "Bad request."), "x").next).toBe("newPhoto");
  });

  it("has nothing to retry once signed out", () => {
    expect(stylistProblem(new BackendError({ kind: "notSignedIn" }), "check this fit")).toEqual({
      message: "You've been signed out. Sign in again to check this fit.",
      next: "later",
    });
  });
});
