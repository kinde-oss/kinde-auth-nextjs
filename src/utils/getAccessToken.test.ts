import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockSessionManager = vi.hoisted(() => vi.fn());
const mockValidateToken = vi.hoisted(() => vi.fn());

vi.mock("../config", () => ({ config: mockConfig }));
vi.mock("../session/sessionManager", () => ({
  sessionManager: mockSessionManager,
}));
vi.mock("./jwt/validation", () => ({ validateToken: mockValidateToken }));
vi.mock("../session/kindeServerClient", () => ({ kindeClient: {} }));

import { getAccessToken } from "./getAccessToken";

const withToken = (token: unknown) => {
  const getSessionItem = vi.fn().mockResolvedValue(token);
  mockSessionManager.mockResolvedValue({ getSessionItem });
  return getSessionItem;
};

describe("getAccessToken", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the token when it is valid", async () => {
    const getSessionItem = withToken("valid.jwt");
    mockValidateToken.mockResolvedValue(true);
    const req = {} as any;
    const res = {} as any;

    expect(await getAccessToken(req, res)).toBe("valid.jwt");
    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(getSessionItem).toHaveBeenCalledWith("access_token");
    expect(mockValidateToken).toHaveBeenCalledWith({ token: "valid.jwt" });
  });

  it.each([
    [null, false],
    [{ not: "a string" }, false],
    [null, true],
    [123, true],
  ])(
    "returns null for missing or non-string token %j (debug %s)",
    async (token, debug) => {
      mockConfig.isDebugMode = debug;
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      withToken(token);

      expect(await getAccessToken({} as any)).toBeNull();
      expect(mockValidateToken).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledTimes(debug ? 1 : 0);
    },
  );

  it.each([false, true])(
    "returns null for an invalid token (debug %s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      withToken("bad.jwt");
      mockValidateToken.mockResolvedValue(false);

      expect(await getAccessToken({} as any)).toBeNull();
      if (debug)
        expect(errorSpy).toHaveBeenCalledWith("getAccessToken: invalid token");
      else expect(errorSpy).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "returns null when the session throws (debug %s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const error = new Error("cookies unavailable");
      mockSessionManager.mockRejectedValue(error);

      expect(await getAccessToken({} as any)).toBeNull();
      if (debug) expect(errorSpy).toHaveBeenCalledWith("getAccessToken", error);
      else expect(errorSpy).not.toHaveBeenCalled();
    },
  );
});
