import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockRefreshTokensSingleFlight = vi.hoisted(() => vi.fn());
const mockSessionManager = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
// Imported transitively by the session helper factories.
vi.mock("./kindeServerClient", () => ({ kindeClient: {} }));
vi.mock("../utils/refreshTokensSingleFlight", () => ({
  refreshTokensSingleFlight: mockRefreshTokensSingleFlight,
}));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getKindeServerSession as sessionHandler } from "./index";

describe("sessionHandler (getKindeServerSession)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes all session helpers as functions", () => {
    const handler = sessionHandler();
    expect(Object.keys(handler).sort()).toEqual(
      [
        "refreshTokens",
        "getAccessToken",
        "getBooleanFlag",
        "getFlag",
        "getIdToken",
        "getIdTokenRaw",
        "getAccessTokenRaw",
        "getIntegerFlag",
        "getOrganization",
        "getPermission",
        "getPermissions",
        "getStringFlag",
        "getUser",
        "getUserOrganizations",
        "isAuthenticated",
        "getRoles",
        "getClaim",
        "getEntitlements",
      ].sort(),
    );
    Object.values(handler).forEach((fn) => expect(fn).toBeTypeOf("function"));
  });

  it("refreshTokens refreshes via single-flight with the request session and commits to it", async () => {
    const session = { id: "session" };
    const response = { access_token: "new" };
    mockSessionManager.mockResolvedValue(session);
    mockRefreshTokensSingleFlight.mockResolvedValue(response);
    const req = {} as any;
    const res = {} as any;

    expect(await sessionHandler(req, res).refreshTokens()).toBe(response);
    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(mockRefreshTokensSingleFlight).toHaveBeenCalledWith(session, true);
  });

  it.each([false, true])(
    "refreshTokens returns null on error (debug %s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const error = new Error("fail");
      mockSessionManager.mockResolvedValue({});
      mockRefreshTokensSingleFlight.mockRejectedValue(error);

      expect(await sessionHandler().refreshTokens()).toBeNull();
      if (debug) expect(errorSpy).toHaveBeenCalledWith(error);
      else expect(errorSpy).not.toHaveBeenCalled();
    },
  );

  it("refreshTokens returns null when the session manager cannot be created", async () => {
    mockSessionManager.mockRejectedValue(new Error("no cookies"));
    expect(await sessionHandler().refreshTokens()).toBeNull();
    expect(mockRefreshTokensSingleFlight).not.toHaveBeenCalled();
  });
});
