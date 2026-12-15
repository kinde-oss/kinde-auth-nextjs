import { describe, it, expect } from "vitest";
import {
  STEP_UP_ATTEMPT_TTL_MS,
  currentRoute,
  isRecentStepUpAttempt,
  serializeStepUpAttempt,
} from "./attempt";
import { canonicalizeAttemptRoute } from "./returnPath";

describe("canonicalizeAttemptRoute", () => {
  it("strips transient step-up error query keys", () => {
    expect(
      canonicalizeAttemptRoute(
        "/payouts?error=unmet_authentication_requirements&error_description=x&acr=mfa&max_age=300&keep=1",
      ),
    ).toBe("/payouts?keep=1");
  });

  it("rejects protocol-relative paths", () => {
    expect(canonicalizeAttemptRoute("//evil.example/payouts")).toBe("/");
  });
});

describe("step-up attempt loop guard", () => {
  it("serializes a canonical route", () => {
    const raw = serializeStepUpAttempt(
      "/payouts?error=unmet_authentication_requirements",
    );
    expect(JSON.parse(raw).route).toBe("/payouts");
  });

  it("matches when the live URL has error query params", () => {
    const now = Date.now();
    const raw = serializeStepUpAttempt("/payouts");
    expect(
      isRecentStepUpAttempt(
        raw,
        "/payouts?error=unmet_authentication_requirements&acr=mfa",
        now,
      ),
    ).toBe(true);
  });

  it("does not match a different path", () => {
    const now = Date.now();
    const raw = serializeStepUpAttempt("/payouts");
    expect(isRecentStepUpAttempt(raw, "/settings", now)).toBe(false);
  });

  it("expires after the TTL", () => {
    const now = Date.now();
    expect(
      isRecentStepUpAttempt(
        JSON.stringify({
          route: "/payouts",
          at: now - STEP_UP_ATTEMPT_TTL_MS - 1,
        }),
        "/payouts",
        now,
      ),
    ).toBe(false);
  });

  it("currentRoute canonicalizes search", () => {
    expect(currentRoute("/payouts", "?error=x&tab=1")).toBe("/payouts?tab=1");
  });
});
