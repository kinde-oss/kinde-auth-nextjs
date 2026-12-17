import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockGetAccessToken = vi.hoisted(() => vi.fn());
const mockRedirectOnExpiredToken = vi.hoisted(() => vi.fn());
const mockGetUser = vi.hoisted(() => vi.fn());
const mockGetUserFactory = vi.hoisted(() => vi.fn(() => mockGetUser));

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("../utils/getAccessToken", () => ({
  getAccessToken: mockGetAccessToken,
}));
vi.mock("../utils/redirectOnExpiredToken", () => ({
  redirectOnExpiredToken: mockRedirectOnExpiredToken,
}));
vi.mock("./getUser", () => ({ getUserFactory: mockGetUserFactory }));
vi.mock("../utils/jwt/validation", () => ({ isTokenExpired: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import { isAuthenticatedFactory } from "./isAuthenticated";

describe("isAuthenticatedFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns true when there is a token and a user", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockGetAccessToken.mockResolvedValue("access.token");
    mockGetUser.mockResolvedValue({ id: "kp_1" });
    const req = {} as any;
    const res = {} as any;

    expect(await isAuthenticatedFactory(req, res)()).toBe(true);
    expect(mockGetAccessToken).toHaveBeenCalledWith(req, res);
    expect(mockRedirectOnExpiredToken).toHaveBeenCalledWith("access.token");
    expect(mockGetUserFactory).toHaveBeenCalledWith(req, res);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it("returns false when there is no user", async () => {
    mockGetAccessToken.mockResolvedValue("access.token");
    mockGetUser.mockResolvedValue(null);
    expect(await isAuthenticatedFactory()()).toBe(false);
  });

  it("returns false when there is no token", async () => {
    mockGetAccessToken.mockResolvedValue(null);
    mockGetUser.mockResolvedValue(null);
    expect(await isAuthenticatedFactory()()).toBe(false);
  });

  it("logs in debug mode", async () => {
    mockConfig.isDebugMode = true;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockGetAccessToken.mockResolvedValue("access.token");
    mockGetUser.mockResolvedValue({ id: "kp_1" });

    await isAuthenticatedFactory()();

    expect(logSpy).toHaveBeenCalledWith(
      "isAuthenticatedFactory: running redirectOnExpiredToken check",
    );
  });

  it("propagates the redirect thrown for expired tokens", async () => {
    mockGetAccessToken.mockResolvedValue("expired.token");
    mockRedirectOnExpiredToken.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });

    await expect(isAuthenticatedFactory()()).rejects.toThrow("NEXT_REDIRECT");
    expect(mockGetUserFactory).not.toHaveBeenCalled();
  });
});
