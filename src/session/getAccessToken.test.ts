import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockGetToken = vi.hoisted(() => vi.fn());
const mockRedirectOnExpiredToken = vi.hoisted(() => vi.fn());
const mockJwtDecoder = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("../utils/getAccessToken", () => ({ getAccessToken: mockGetToken }));
vi.mock("../utils/redirectOnExpiredToken", () => ({
  redirectOnExpiredToken: mockRedirectOnExpiredToken,
}));
vi.mock("@kinde/jwt-decoder", () => ({ jwtDecoder: mockJwtDecoder }));
vi.mock("./sessionManager", () => ({ sessionManager: vi.fn() }));

import { getAccessTokenFactory } from "./getAccessToken";

describe("getAccessTokenFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("checks for expiry and returns the decoded token", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockGetToken.mockResolvedValue("raw.token");
    mockJwtDecoder.mockReturnValue({ sub: "kp_1" });
    const req = {} as any;
    const res = {} as any;

    const result = await getAccessTokenFactory(req, res)();

    expect(mockGetToken).toHaveBeenCalledWith(req, res);
    expect(mockRedirectOnExpiredToken).toHaveBeenCalledWith("raw.token");
    expect(mockJwtDecoder).toHaveBeenCalledWith("raw.token");
    expect(result).toEqual({ sub: "kp_1" });
    expect(logSpy).not.toHaveBeenCalled();
  });

  it("logs in debug mode", async () => {
    mockConfig.isDebugMode = true;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockGetToken.mockResolvedValue("raw.token");
    mockJwtDecoder.mockReturnValue({ sub: "kp_1" });

    await getAccessTokenFactory()();

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining("running redirectOnExpiredToken check"),
    );
  });

  it.each([false, true])(
    "returns null when redirect throws (debug %s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      vi.spyOn(console, "log").mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const error = new Error("NEXT_REDIRECT");
      mockGetToken.mockResolvedValue("expired.token");
      mockRedirectOnExpiredToken.mockImplementation(() => {
        throw error;
      });

      expect(await getAccessTokenFactory()()).toBeNull();
      expect(mockJwtDecoder).not.toHaveBeenCalled();
      if (debug) expect(errorSpy).toHaveBeenCalledWith(error);
      else expect(errorSpy).not.toHaveBeenCalled();
    },
  );
});
