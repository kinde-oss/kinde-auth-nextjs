import { describe, it, expect, vi } from "vitest";

vi.mock("@kinde/jwt-decoder", () => ({
  jwtDecoder: vi.fn(),
}));

import { jwtDecoder } from "@kinde/jwt-decoder";
import {
  STEP_UP_CLOCK_SKEW_SECONDS,
  returnedContextMeetsRequest,
  standingMaxAgeWouldReject,
} from "./validateReturnedContext";

const mockJwtDecoder = vi.mocked(jwtDecoder);

describe("returnedContextMeetsRequest", () => {
  it("accepts phr when mfa was requested", () => {
    mockJwtDecoder.mockReturnValue({
      acr: "phr",
      auth_time: 1_700_000_000,
    });
    expect(
      returnedContextMeetsRequest({
        idToken: "id.jwt",
        requestedAcr: "mfa",
      }),
    ).toBe(true);
  });

  it("rejects when acr is too weak", () => {
    mockJwtDecoder.mockReturnValue({
      auth_time: 1_700_000_000,
    });
    expect(
      returnedContextMeetsRequest({
        idToken: "id.jwt",
        requestedAcr: "mfa",
      }),
    ).toBe(false);
  });

  it("treats maxAge 0 as since step-up started, with clock skew", () => {
    const startedAt = 1_700_000_000;
    mockJwtDecoder.mockReturnValue({
      acr: "mfa",
      auth_time: startedAt - STEP_UP_CLOCK_SKEW_SECONDS,
    });
    expect(
      returnedContextMeetsRequest({
        idToken: "id.jwt",
        requestedAcr: "mfa",
        requestedMaxAge: 0,
        stepUpStartedAt: startedAt,
        now: startedAt + 10,
      }),
    ).toBe(true);

    mockJwtDecoder.mockReturnValue({
      acr: "mfa",
      auth_time: startedAt - STEP_UP_CLOCK_SKEW_SECONDS - 1,
    });
    expect(
      returnedContextMeetsRequest({
        idToken: "id.jwt",
        requestedMaxAge: 0,
        stepUpStartedAt: startedAt,
        now: startedAt + 10,
      }),
    ).toBe(false);
  });
});

describe("standingMaxAgeWouldReject", () => {
  it("rejects when auth_time is older than standing maxAge (no skew)", () => {
    const now = 1_700_000_060;
    mockJwtDecoder.mockReturnValue({ auth_time: now - 61 });
    expect(
      standingMaxAgeWouldReject({
        idToken: "id.jwt",
        requestedMaxAge: 60,
        now,
      }),
    ).toBe(true);
  });

  it("accepts when auth_time is within standing maxAge", () => {
    const now = 1_700_000_060;
    mockJwtDecoder.mockReturnValue({ auth_time: now - 60 });
    expect(
      standingMaxAgeWouldReject({
        idToken: "id.jwt",
        requestedMaxAge: 60,
        now,
      }),
    ).toBe(false);
  });

  it("does not apply to one-shot maxAge 0", () => {
    mockJwtDecoder.mockReturnValue({ auth_time: 1 });
    expect(
      standingMaxAgeWouldReject({
        idToken: "id.jwt",
        requestedMaxAge: 0,
      }),
    ).toBe(false);
  });
});
