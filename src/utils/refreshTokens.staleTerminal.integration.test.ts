import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@kinde/jwt-validator", () => ({
  validateToken: vi.fn(),
}));

vi.mock("../config", () => ({
  config: { issuerURL: "https://example.kinde.com", isDebugMode: false },
}));

vi.mock("../session/kindeServerClient", () => ({
  kindeClient: { refreshTokens: vi.fn() },
}));

vi.mock("@kinde/jwt-decoder", () => ({
  jwtDecoder: vi.fn().mockReturnValue({
    exp: Math.floor(Date.now() / 1000) + 3600,
    ksp: { persistent: true },
  }),
}));

import { kindeClient } from "../session/kindeServerClient";
import { refreshTokens } from "./refreshTokens";
import { __resetExchangedRefreshTokenMemoryForTests } from "./exchangedRefreshTokenMemory";
import { __resetRefreshTokensSingleFlightForTests } from "./refreshTokensSingleFlight";
import {
  __resetStaleRefreshTokenGuardForTests,
  STALE_TERMINAL_MIN_INTERVAL_MS,
} from "./staleRefreshTokenGuard";

/**
 * Unmocked single-flight + stale guard: failed STALE attempts must not leave a
 * confirmed exchange mark that blocks terminal cleanup for dead tokens.
 */
describe("refreshTokens + single-flight stale terminal (integration)", () => {
  const session = {
    getSessionItem: vi.fn(),
    setSessionItem: vi.fn(),
    removeSessionItem: vi.fn(),
    destroySession: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    __resetRefreshTokensSingleFlightForTests();
    __resetStaleRefreshTokenGuardForTests();
    __resetExchangedRefreshTokenMemoryForTests();
    session.getSessionItem.mockResolvedValue("refresh_token_abc");
    session.destroySession.mockResolvedValue(undefined);
    vi.mocked(kindeClient.refreshTokens).mockRejectedValue({
      errorCode: "STALE_REFRESH_TOKEN",
      message: "stale",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("destroys the session after grace when STALE retries never rotate", async () => {
    await expect(refreshTokens(session as any)).resolves.toBe(false);
    expect(session.destroySession).not.toHaveBeenCalled();

    // Immediate retry stays non-terminal (grace).
    await expect(refreshTokens(session as any)).resolves.toBe(false);
    expect(session.destroySession).not.toHaveBeenCalled();

    vi.advanceTimersByTime(STALE_TERMINAL_MIN_INTERVAL_MS + 1);

    await expect(refreshTokens(session as any)).resolves.toBe(false);
    expect(session.destroySession).toHaveBeenCalledTimes(1);
  });

  it("does not destroy after grace when a prior in-process rotation succeeded", async () => {
    vi.mocked(kindeClient.refreshTokens)
      .mockResolvedValueOnce({
        access_token: "access",
        id_token: "id",
        refresh_token: "refresh_token_rotated",
      } as any)
      .mockRejectedValue({
        errorCode: "STALE_REFRESH_TOKEN",
        message: "stale",
      });

    // Successful rotation of abc → rotated (confirms exchange of abc).
    await expect(
      (await import("./refreshTokensSingleFlight")).refreshTokensSingleFlight(
        session as any,
        false,
      ),
    ).resolves.toMatchObject({ refresh_token: "refresh_token_rotated" });

    // Slow route still holding abc: first STALE non-terminal.
    await expect(refreshTokens(session as any)).resolves.toBe(false);
    expect(session.destroySession).not.toHaveBeenCalled();

    vi.advanceTimersByTime(STALE_TERMINAL_MIN_INTERVAL_MS + 1);

    // Still non-terminal — process knows abc was already rotated.
    await expect(refreshTokens(session as any)).resolves.toBe(false);
    expect(session.destroySession).not.toHaveBeenCalled();
  });
});
