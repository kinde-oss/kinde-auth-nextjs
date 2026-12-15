import { describe, it, expect } from "vitest";
import { buildStepUpRedirectUrl } from "./buildStepUpRedirectUrl";

describe("buildStepUpRedirectUrl", () => {
  it("merges into an existing query string instead of appending a second ?", () => {
    const url = buildStepUpRedirectUrl("/api/auth/login?connection_id=x", {
      acr: "mfa",
      maxAge: 300,
      returnTo: "/payouts",
      asLogin: true,
    });
    expect(url).toBe(
      "/api/auth/login?connection_id=x&acr_values=mfa&max_age=300&post_login_redirect_url=%2Fpayouts",
    );
  });

  it("preserves a fragment", () => {
    const url = buildStepUpRedirectUrl("/api/auth/login#section", {
      acr: "phr",
      asLogin: true,
    });
    expect(url).toBe("/api/auth/login?acr_values=phr#section");
  });
});
