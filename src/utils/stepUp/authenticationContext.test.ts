import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../config/index", () => ({
  config: {
    issuerURL: "https://example.kinde.com",
  },
}));

vi.mock("@kinde/js-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@kinde/js-utils")>();
  return {
    ...actual,
    isStepUpSupported: vi.fn(),
  };
});

import * as jsUtils from "@kinde/js-utils";
import {
  getAuthenticationContextFromTokens,
  hasAuthenticationContext,
  tokensMeetAuthenticationContext,
} from "./authenticationContext";

describe("authenticationContext helpers", () => {
  let isStepUpSupportedSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    isStepUpSupportedSpy = vi
      .spyOn(jsUtils, "isStepUpSupported")
      .mockResolvedValue(true);
  });

  it("reads acr / amr / authTime from the ID token", async () => {
    const ctx = await getAuthenticationContextFromTokens({
      idToken: {
        acr: "mfa",
        amr: ["pwd", "otp"],
        auth_time: 1_700_000_000,
        iss: "https://example.kinde.com",
      },
    });

    expect(ctx).toEqual({
      acr: "mfa",
      amr: ["pwd", "otp"],
      authTime: 1_700_000_000,
    });
  });

  it("treats phr as satisfying mfa", () => {
    expect(
      hasAuthenticationContext(
        { acr: "phr", amr: [], authTime: 1_700_000_000 },
        { acr: "mfa" },
      ),
    ).toBe(true);
  });

  it("fails maxAge when authTime is missing", () => {
    expect(
      hasAuthenticationContext(
        { acr: "mfa", amr: [], authTime: null },
        { maxAge: 300 },
        1_700_000_100,
      ),
    ).toBe(false);
  });

  it("nulls authTime when discovery says step-up is unsupported", async () => {
    isStepUpSupportedSpy.mockResolvedValue(false);

    const ctx = await getAuthenticationContextFromTokens(
      {
        idToken: {
          acr: "mfa",
          auth_time: 1_700_000_000,
          iss: "https://example.kinde.com",
        },
      },
      { checkDiscovery: true },
    );

    expect(ctx?.authTime).toBeNull();
    expect(ctx?.acr).toBe("mfa");
  });

  it("tokensMeetAuthenticationContext runs discovery for maxAge checks", async () => {
    const now = 1_700_000_100;
    const ok = await tokensMeetAuthenticationContext(
      {
        idToken: {
          acr: "mfa",
          auth_time: now - 10,
          iss: "https://example.kinde.com",
        },
      },
      { acr: "mfa", maxAge: 300 },
      now,
    );

    expect(ok).toBe(true);
    expect(isStepUpSupportedSpy).toHaveBeenCalledWith(
      "https://example.kinde.com",
    );
  });
});
