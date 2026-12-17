import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  isDebugMode: false,
  apiPath: "/api/auth",
}));
const mockRedirect = vi.hoisted(() => vi.fn());
const mockIsTokenExpired = vi.hoisted(() => vi.fn());

vi.mock("../config", () => ({
  config: mockConfig,
  routes: { login: "login" },
}));
vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("./jwt/validation", () => ({ isTokenExpired: mockIsTokenExpired }));

import { redirectOnExpiredToken } from "./redirectOnExpiredToken";

describe("redirectOnExpiredToken", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([false, true])("does nothing without a token (debug %s)", (debug) => {
    mockConfig.isDebugMode = debug;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    redirectOnExpiredToken(null);

    expect(mockIsTokenExpired).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
    if (debug)
      expect(logSpy).toHaveBeenCalledWith(
        "redirectOnExpiredToken: no token, not redirecting",
      );
    else expect(logSpy).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "does not redirect for a valid token (debug %s)",
    (debug) => {
      mockConfig.isDebugMode = debug;
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      mockIsTokenExpired.mockReturnValue(false);

      redirectOnExpiredToken("valid.jwt");

      expect(mockIsTokenExpired).toHaveBeenCalledWith("valid.jwt");
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledTimes(debug ? 2 : 0);
    },
  );

  it.each([false, true])(
    "redirects to login for an expired token (debug %s)",
    (debug) => {
      mockConfig.isDebugMode = debug;
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      mockIsTokenExpired.mockReturnValue(true);

      redirectOnExpiredToken("expired.jwt");

      expect(mockRedirect).toHaveBeenCalledWith("/api/auth/login");
      if (debug)
        expect(logSpy).toHaveBeenCalledWith(
          "redirectOnExpiredToken: token is defined and expired, redirecting",
        );
      else expect(logSpy).not.toHaveBeenCalled();
    },
  );
});
