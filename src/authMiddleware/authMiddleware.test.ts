import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  getIdToken: vi.fn(),
  isTokenExpired: vi.fn(),
  jwtDecoder: vi.fn(),
  refreshTokensSingleFlight: vi.fn(),
  shouldClearSessionForRefreshError: vi.fn(),
  sessionManager: vi.fn(),
  getSessionItem: vi.fn(),
}));

const mockConfig = vi.hoisted(() => ({
  isDebugMode: false,
  apiPath: "/api/auth",
  redirectURL: "https://app.example.com",
}));

vi.mock("../config/index", () => ({
  config: mockConfig,
  routes: { login: "login", register: "register", setup: "setup" },
}));
vi.mock("../utils/getAccessToken", () => ({
  getAccessToken: mocks.getAccessToken,
}));
vi.mock("../utils/getIdToken", () => ({ getIdToken: mocks.getIdToken }));
vi.mock("../utils/jwt/validation", () => ({
  isTokenExpired: mocks.isTokenExpired,
}));
vi.mock("@kinde/jwt-decoder", () => ({ jwtDecoder: mocks.jwtDecoder }));
vi.mock("../utils/refreshTokensSingleFlight", () => ({
  refreshTokensSingleFlight: mocks.refreshTokensSingleFlight,
}));
vi.mock("../utils/staleRefreshTokenGuard", () => ({
  shouldClearSessionForRefreshError: mocks.shouldClearSessionForRefreshError,
}));
vi.mock("../session/sessionManager", () => ({
  sessionManager: mocks.sessionManager,
}));
vi.mock("../utils/cookies/getStandardCookieOptions", () => ({
  getStandardCookieOptions: () => ({ maxAge: 100, path: "/", httpOnly: true }),
}));
vi.mock("../utils/cookies/getSplitSerializedCookies", () => ({
  getSplitCookies: (name: string, value: string) => [
    { name, value, options: { maxAge: 100, path: "/", httpOnly: true } },
  ],
}));

import { withAuth } from "./authMiddleware";

const req = (path: string) =>
  new NextRequest(new URL(path, "https://app.example.com"));

const location = (res: Response) => res.headers.get("location");

const refreshed = {
  access_token: "access.new",
  id_token: "id.new",
  refresh_token: "refresh.new",
};

// clearSessionCookiesOnResponse (real) writes Max-Age=0 for every Kinde cookie.
const isCleared = (res: NextResponse, name: string) => {
  const cookie = res.cookies.get(name);
  return cookie?.value === "" && cookie?.maxAge === 0;
};

const ACCESS = { sub: "kp_1", ksp: { persistent: true } };
const ID = {
  sub: "kp_1",
  email: "a@b.com",
  given_name: "Ada",
  family_name: "L",
  picture: "p.png",
};

const signedIn = () => {
  mocks.getAccessToken.mockResolvedValue("access.jwt");
  mocks.getIdToken.mockResolvedValue("id.jwt");
  mocks.isTokenExpired.mockReturnValue(false);
  mocks.jwtDecoder.mockImplementation((t: string) =>
    t.startsWith("id") ? ID : ACCESS,
  );
};

const session = { getSessionItem: mocks.getSessionItem };

describe("authMiddleware / withAuth", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    mockConfig.isDebugMode = false;
    mocks.sessionManager.mockResolvedValue(session);
    mocks.getSessionItem.mockResolvedValue("refresh.old");
  });

  it("ignores a non-array publicPaths option and keeps the defaults", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.getIdToken.mockResolvedValue(null);

    const res = await withAuth({ publicPaths: "/about" })(req("/about"));

    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  it("falls back to login if building the invitation redirect fails", async () => {
    class ThrowingParams extends URLSearchParams {
      set(): void {
        throw new Error("set failed");
      }
    }
    vi.stubGlobal("URLSearchParams", ThrowingParams);

    const res = await withAuth(req("/join?invitation_code=inv_1"));

    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  it("redirects to login when only the id token cannot be decoded", async () => {
    signedIn();
    mocks.jwtDecoder.mockImplementation((t: string) => {
      if (t.startsWith("id")) throw new Error("bad id token");
      return ACCESS;
    });

    const res = await withAuth(req("/dashboard"));

    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  it("passes through the SDK's own auth routes", async () => {
    for (const path of [
      "/api/auth/login",
      "/api/auth/kinde_callback",
      "/api/auth/register",
      "/api/auth/setup",
    ]) {
      const res = await withAuth(req(path));
      expect(location(res)).toBeNull();
    }
    expect(mocks.getAccessToken).not.toHaveBeenCalled();
  });

  it("redirects unauthenticated users on protected paths to login", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.getIdToken.mockResolvedValue(null);

    const res = await withAuth(req("/dashboard"));

    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  it("lets unauthenticated users reach public paths", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.getIdToken.mockResolvedValue(null);
    mocks.isTokenExpired.mockReturnValue(false);

    const res = await withAuth({ publicPaths: ["/about"] })(req("/about"));

    expect(location(res)).toBeNull();
  });

  it("adds org_code and post_login_redirect_url to the login redirect", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.getIdToken.mockResolvedValue(null);

    const res = await withAuth({
      orgCode: "org_9",
      isReturnToCurrentPage: true,
      redirectURLBase: "https://base.example.com",
    })(req("/settings?tab=2"));

    const url = new URL(location(res)!);
    expect(url.origin).toBe("https://base.example.com");
    expect(url.pathname).toBe("/api/auth/login");
    expect(url.searchParams.get("org_code")).toBe("org_9");
    expect(url.searchParams.get("post_login_redirect_url")).toBe(
      "/settings?tab=2",
    );
  });

  it("returns 401 JSON instead of redirecting unauthenticated POST requests", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.getIdToken.mockResolvedValue(null);
    const request = new NextRequest(
      new URL("/api/data", "https://app.example.com"),
      { method: "POST" },
    );

    const res = await withAuth(request);

    expect(res.status).toBe(401);
    expect(location(res)).toBeNull();
  });

  it("returns 401 JSON for fetch-style GETs that prefer JSON", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.getIdToken.mockResolvedValue(null);
    const request = new NextRequest(
      new URL("/api/data", "https://app.example.com"),
      { headers: { accept: "application/json" } },
    );

    const res = await withAuth(request);

    expect(res.status).toBe(401);
  });

  it("still redirects App Router RSC fetches", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.getIdToken.mockResolvedValue(null);
    const request = new NextRequest(
      new URL("/dashboard", "https://app.example.com"),
      { headers: { rsc: "1", "sec-fetch-dest": "empty" } },
    );

    const res = await withAuth(request);

    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  it("returns 401 JSON for invitation links requested by API clients", async () => {
    const request = new NextRequest(
      new URL("/join?invitation_code=inv_1", "https://app.example.com"),
      { method: "POST" },
    );

    const res = await withAuth(request);

    expect(res.status).toBe(401);
    expect(location(res)).toBeNull();
  });

  it("ignores a blank invitation code", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    mocks.getIdToken.mockResolvedValue(null);

    const res = await withAuth(req("/join?invitation_code=%20"));

    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  it("awaits an async isAuthorized callback", async () => {
    signedIn();

    const res = await withAuth({ isAuthorized: async () => false })(
      req("/admin"),
    );

    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  it("redirects invitation links to register", async () => {
    const res = await withAuth(req("/join?invitation_code=inv_1"));

    const url = new URL(location(res)!);
    expect(url.pathname).toBe("/api/auth/register");
    expect(url.searchParams.get("invitation_code")).toBe("inv_1");
    expect(url.searchParams.get("is_invitation")).toBe("true");
    expect(mocks.getAccessToken).not.toHaveBeenCalled();
  });

  it("allows signed-in users with valid tokens", async () => {
    signedIn();

    const res = await withAuth(req("/dashboard"));

    expect(location(res)).toBeNull();
    expect(mocks.refreshTokensSingleFlight).not.toHaveBeenCalled();
  });

  it("redirects to login when isAuthorized rejects the token", async () => {
    signedIn();
    const isAuthorized = vi.fn().mockReturnValue(false);

    const res = await withAuth({ isAuthorized })(req("/admin"));

    expect(isAuthorized).toHaveBeenCalledWith(
      expect.objectContaining({ token: ACCESS }),
    );
    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  it("redirects to login when a token cannot be decoded", async () => {
    signedIn();
    mocks.jwtDecoder.mockImplementation(() => {
      throw new Error("bad jwt");
    });

    const res = await withAuth(req("/dashboard"));

    expect(location(res)).toBe("https://app.example.com/api/auth/login");
  });

  describe("token refresh", () => {
    beforeEach(() => {
      signedIn();
      mocks.isTokenExpired.mockReturnValue(true);
    });

    it("sets refreshed persistent cookies on the response", async () => {
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      const res = await withAuth(req("/dashboard"));

      // Middleware never commits through the session manager; it writes
      // cookies to the response itself.
      expect(mocks.refreshTokensSingleFlight).toHaveBeenCalledWith(
        session,
        false,
      );
      expect(location(res)).toBeNull();
      expect(res.cookies.get("access_token")?.value).toBe("access.new");
      expect(res.cookies.get("id_token")?.value).toBe("id.new");
      expect(res.cookies.get("refresh_token")?.value).toBe("refresh.new");
      expect(res.cookies.get("access_token")?.maxAge).toBe(100);
    });

    it("drops maxAge for non-persistent sessions", async () => {
      mocks.jwtDecoder.mockImplementation((t: string) =>
        t.startsWith("id") ? ID : { ...ACCESS, ksp: { persistent: false } },
      );
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      const res = await withAuth(req("/dashboard"));

      expect(res.cookies.get("access_token")?.maxAge).toBeUndefined();
      expect(res.cookies.get("refresh_token")?.maxAge).toBeUndefined();
    });

    it("treats sessions as persistent when the refreshed token has no ksp claim", async () => {
      mocks.jwtDecoder.mockImplementation((t: string) =>
        t.startsWith("id") ? ID : t === "access.new" ? null : ACCESS,
      );
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      const res = await withAuth(req("/dashboard"));

      expect(res.cookies.get("refresh_token")?.maxAge).toBe(100);
    });

    it("defaults to persistent when ksp.persistent is absent", async () => {
      mocks.jwtDecoder.mockImplementation((t: string) =>
        t.startsWith("id") ? ID : { sub: "kp_1" },
      );
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      const res = await withAuth(req("/dashboard"));

      expect(res.cookies.get("access_token")?.maxAge).toBe(100);
    });

    it("redirects to login when the refreshed tokens cannot be written to cookies", async () => {
      mocks.jwtDecoder.mockImplementation((t: string) => {
        if (t === "access.new") throw new Error("bad refreshed token");
        return t.startsWith("id") ? ID : ACCESS;
      });
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      const res = await withAuth(req("/dashboard"));

      expect(location(res)).toBe("https://app.example.com/api/auth/login");
    });

    it("passes the failed refresh token to the stale guard", async () => {
      const error = new Error("invalid_grant");
      mocks.refreshTokensSingleFlight.mockRejectedValue(error);
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);

      await withAuth(req("/dashboard"));

      expect(mocks.getSessionItem).toHaveBeenCalledWith("refresh_token");
      expect(mocks.shouldClearSessionForRefreshError).toHaveBeenCalledWith(
        session,
        error,
        "refresh.old",
      );
    });

    it("passes null to the stale guard when the session has no string refresh token", async () => {
      const error = new Error("invalid_grant");
      mocks.refreshTokensSingleFlight.mockRejectedValue(error);
      mocks.getSessionItem.mockResolvedValue(undefined);
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);

      await withAuth(req("/dashboard"));

      expect(mocks.shouldClearSessionForRefreshError).toHaveBeenCalledWith(
        session,
        error,
        null,
      );
    });

    it("redirects to login and clears cookies on a terminal refresh failure (protected path)", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(
        new Error("invalid_grant"),
      );
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);

      const res = await withAuth(req("/dashboard"));

      expect(location(res)).toBe("https://app.example.com/api/auth/login");
      expect(isCleared(res, "access_token")).toBe(true);
      expect(isCleared(res, "id_token")).toBe(true);
      expect(isCleared(res, "refresh_token")).toBe(true);
    });

    it("clears split session cookies present on the request on a terminal failure", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(
        new Error("invalid_grant"),
      );
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);
      const request = req("/dashboard");
      request.cookies.set("access_token0", "chunk");

      const res = await withAuth(request);

      expect(isCleared(res, "access_token0")).toBe(true);
    });

    it("passes through but clears cookies on a terminal refresh failure (public path)", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(
        new Error("invalid_grant"),
      );
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);

      const res = await withAuth({ publicPaths: ["/"] })(req("/"));

      expect(location(res)).toBeNull();
      expect(res.status).toBe(200);
      expect(isCleared(res, "access_token")).toBe(true);
      expect(isCleared(res, "refresh_token")).toBe(true);
    });

    it("redirects to login but keeps cookies on a non-terminal refresh failure (protected path)", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(new Error("stale"));
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(false);

      const res = await withAuth(req("/dashboard"));

      expect(location(res)).toBe("https://app.example.com/api/auth/login");
      expect(res.cookies.get("access_token")).toBeUndefined();
      expect(res.cookies.get("refresh_token")).toBeUndefined();
    });

    it("passes through and keeps cookies on a non-terminal refresh failure (public path)", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(new Error("stale"));
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(false);

      const res = await withAuth({ publicPaths: ["/"] })(req("/"));

      expect(location(res)).toBeNull();
      expect(res.cookies.getAll()).toEqual([]);
    });

    it("returns a 401 JSON response instead of redirecting for API requests when refresh fails", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(new Error("stale"));
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(false);
      const request = new NextRequest(
        new URL("/api/data", "https://app.example.com"),
        { method: "POST" },
      );

      const res = await withAuth(request);

      expect(res.status).toBe(401);
      expect(location(res)).toBeNull();
      expect(await res.json()).toEqual({
        statusCode: 401,
        message: "Unauthorized",
      });
    });

    // refreshResponse.access_token is read before the `!refreshResponse`
    // guard, so a null result throws a TypeError inside the try block and is
    // routed through the refresh-error path (the guard itself is unreachable).
    it("treats a null refresh result as a refresh error (protected path)", async () => {
      mocks.refreshTokensSingleFlight.mockResolvedValue(null);
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(false);

      const res = await withAuth(req("/dashboard"));

      expect(mocks.shouldClearSessionForRefreshError).toHaveBeenCalledWith(
        session,
        expect.any(TypeError),
        "refresh.old",
      );
      expect(location(res)).toBe("https://app.example.com/api/auth/login");
    });

    it("treats a null refresh result as a refresh error (public path)", async () => {
      mocks.refreshTokensSingleFlight.mockResolvedValue(null);
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(false);

      const res = await withAuth({ publicPaths: ["/"] })(req("/"));

      expect(mocks.shouldClearSessionForRefreshError).toHaveBeenCalledWith(
        session,
        expect.any(TypeError),
        "refresh.old",
      );
      expect(location(res)).toBeNull();
      expect(res.cookies.getAll()).toEqual([]);
    });

    it("still writes refreshed cookies on a public path", async () => {
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      const res = await withAuth({ publicPaths: ["/"] })(req("/"));

      expect(location(res)).toBeNull();
      expect(res.cookies.get("access_token")?.value).toBe("access.new");
    });

    it("continues to a public path when the refreshed cookies cannot be written", async () => {
      mocks.jwtDecoder.mockImplementation((t: string) => {
        if (t === "access.new") throw new Error("bad refreshed token");
        return t.startsWith("id") ? ID : ACCESS;
      });
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      const res = await withAuth({ publicPaths: ["/"] })(req("/"));

      expect(location(res)).toBeNull();
    });
  });

  describe("with a wrapped middleware function", () => {
    it("exposes kindeAuth on the request and returns the user's response with refreshed cookies", async () => {
      signedIn();
      mocks.isTokenExpired.mockReturnValue(true);
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);
      const userResponse = NextResponse.next();
      const middleware = vi.fn((r: any) => {
        expect(r.kindeAuth.user).toEqual({
          id: "kp_1",
          email: "a@b.com",
          given_name: "Ada",
          family_name: "L",
          picture: "p.png",
        });
        return userResponse;
      });

      const res = await withAuth(middleware)(req("/dashboard"));

      expect(middleware).toHaveBeenCalledOnce();
      expect(res).toBe(userResponse);
      expect(res.cookies.get("access_token")?.value).toBe("access.new");
    });

    it("returns the SDK response when the user's middleware returns nothing", async () => {
      signedIn();
      const middleware = vi.fn();

      const res = await withAuth(middleware)(req("/dashboard"));

      expect(middleware).toHaveBeenCalledOnce();
      expect(res).toBeInstanceOf(NextResponse);
      expect(location(res)).toBeNull();
    });
  });

  describe("in debug mode", () => {
    let log: ReturnType<typeof vi.spyOn>;
    let error: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      mockConfig.isDebugMode = true;
      log = vi.spyOn(console, "log").mockImplementation(() => {});
      error = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("logs the redirect when tokens are missing", async () => {
      mocks.getAccessToken.mockResolvedValue(null);
      mocks.getIdToken.mockResolvedValue(null);

      await withAuth(req("/dashboard"));

      expect(log).toHaveBeenCalledWith(
        "authMiddleware: no access or id token, redirecting to login",
      );
    });

    it("logs the invitation fallback error", async () => {
      class ThrowingParams extends URLSearchParams {
        set(): void {
          throw new Error("set failed");
        }
      }
      vi.stubGlobal("URLSearchParams", ThrowingParams);

      await withAuth(req("/join?invitation_code=inv_1"));

      expect(error).toHaveBeenCalledWith(
        "authMiddleware: error redirecting to register with invitation code",
        expect.any(Error),
      );
    });

    it("logs the refresh lifecycle and the onSuccess hand-off", async () => {
      signedIn();
      mocks.isTokenExpired.mockReturnValue(true);
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      await withAuth(() => NextResponse.next())(req("/dashboard"));
      await withAuth(() => undefined)(req("/dashboard"));

      const messages = log.mock.calls.map((c) => c[0]);
      expect(messages).toEqual(
        expect.arrayContaining([
          "authMiddleware: access token expired, refreshing",
          "authMiddleware: tokens refreshed",
          "authMiddleware: tokens refreshed and cookies updated",
          "authMiddleware: invoking onSuccess callback",
          "authMiddleware: onSuccess callback returned a response, copying our cookies to it",
          "authMiddleware: onSuccess callback did not return a response, returning our response",
        ]),
      );
    });

    it("logs terminal refresh failures", async () => {
      signedIn();
      mocks.isTokenExpired.mockReturnValue(true);
      mocks.refreshTokensSingleFlight.mockRejectedValue(
        new Error("invalid_grant"),
      );
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);

      await withAuth({ publicPaths: ["/"] })(req("/"));

      expect(error).toHaveBeenCalledWith(
        "authMiddleware: error refreshing tokens",
      );
    });

    it("logs non-terminal refresh failures", async () => {
      signedIn();
      mocks.isTokenExpired.mockReturnValue(true);
      const failure = new Error("stale");
      mocks.refreshTokensSingleFlight.mockRejectedValue(failure);
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(false);

      await withAuth({ publicPaths: ["/"] })(req("/"));

      expect(error).toHaveBeenCalledWith(
        "authMiddleware: non-terminal refresh failure, not clearing cookies",
        failure,
      );
      expect(error).toHaveBeenCalledWith(
        "authMiddleware: error refreshing tokens (non-terminal)",
      );
    });

    it("logs cookie write failures", async () => {
      signedIn();
      mocks.isTokenExpired.mockReturnValue(true);
      mocks.jwtDecoder.mockImplementation((t: string) => {
        if (t === "access.new") throw new Error("bad refreshed token");
        return t.startsWith("id") ? ID : ACCESS;
      });
      mocks.refreshTokensSingleFlight.mockResolvedValue(refreshed);

      await withAuth({ publicPaths: ["/"] })(req("/"));

      expect(error).toHaveBeenCalledWith(
        "authMiddleware: error settings new token in cookie",
      );
    });

    it("logs decode failures", async () => {
      signedIn();
      mocks.jwtDecoder.mockImplementation(() => {
        throw new Error("bad");
      });
      await withAuth(req("/dashboard"));

      mocks.jwtDecoder.mockImplementation((t: string) => {
        if (t.startsWith("id")) throw new Error("bad id");
        return ACCESS;
      });
      await withAuth(req("/dashboard"));

      expect(error).toHaveBeenCalledWith(
        "authMiddleware: access token decode failed, redirecting to login",
      );
      expect(error).toHaveBeenCalledWith(
        "authMiddleware: id token decode failed, redirecting to login",
      );
    });

    it("logs the authorised and rejected outcomes", async () => {
      signedIn();

      await withAuth(req("/dashboard"));
      await withAuth({ isAuthorized: () => false })(req("/dashboard"));

      const messages = log.mock.calls.map((c) => c[0]);
      expect(messages).toContain(
        "authMiddleware: customValidationValid is true, returning response",
      );
      expect(messages).toContain(
        "authMiddleware: default behaviour, redirecting to login",
      );
    });
  });
});
