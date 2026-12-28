// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const requestCookies = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("next/headers", () => ({
  cookies: async () => requestCookies.current,
}));

/**
 * Real middleware, single-flight, stale guard and TypeScript SDK: only the
 * network is stubbed. Every request loads the modules again, because on a
 * serverless host consecutive requests from one browser can each reach an
 * instance with empty module state.
 */
const SITE = "https://app.example.com";
const SESSION_COOKIES = ["access_token", "id_token", "refresh_token"];

const base64Url = (value: object) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const expiredJwt = () =>
  [
    base64Url({ alg: "RS256", typ: "JWT", kid: "k" }),
    base64Url({ iss: "https://example.kinde.com", sub: "kp_1", exp: 1 }),
    "signature",
  ].join(".");

describe("authMiddleware public paths on a serverless host", () => {
  let cookies: Map<string, string>;
  let tokenResponse: () => Response;
  let refreshTokensSent: (string | null)[];

  const invalidGrant = () =>
    Response.json({ error: "invalid_grant" }, { status: 400 });

  const visit = async (
    path = "/",
    { freshInstance = true, sent = new Map(cookies) } = {},
  ) => {
    if (freshInstance) vi.resetModules();
    const { withAuth } = await import("./authMiddleware");
    const req = new NextRequest(new URL(path, SITE), {
      headers: {
        cookie: [...sent].map(([name, value]) => `${name}=${value}`).join("; "),
      },
    });
    requestCookies.current = req.cookies;
    const res: NextResponse = await withAuth({ publicPaths: ["/"] })(req);
    res.cookies.getAll().forEach(({ name, value, maxAge }) => {
      if (maxAge === 0) cookies.delete(name);
      else cookies.set(name, value);
    });
    return res;
  };

  const signInWithDeadRefreshToken = () => {
    cookies.set("access_token", expiredJwt());
    cookies.set("id_token", expiredJwt());
    cookies.set("refresh_token", "dead_refresh_token");
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubEnv("KINDE_ISSUER_URL", "https://example.kinde.com");
    vi.stubEnv("KINDE_CLIENT_ID", "client");
    vi.stubEnv("KINDE_CLIENT_SECRET", "s".repeat(50));
    vi.stubEnv("KINDE_SITE_URL", SITE);
    cookies = new Map();
    refreshTokensSent = [];
    tokenResponse = invalidGrant;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).includes("/oauth2/token")) {
          refreshTokensSent.push(
            new URLSearchParams(String(init?.body)).get("refresh_token"),
          );
          return tokenResponse();
        }
        return Response.json({ keys: [] });
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("does not call the token endpoint for a visitor who never signed in", async () => {
    const res = await visit();

    expect(refreshTokensSent).toEqual([]);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("stops retrying a dead refresh token and signs the visitor out", async () => {
    signInWithDeadRefreshToken();

    for (let minute = 0; minute < 10; minute++) {
      await visit();
      vi.advanceTimersByTime(61_000);
    }

    expect(refreshTokensSent).toEqual([
      "dead_refresh_token",
      "dead_refresh_token",
    ]);
    SESSION_COOKIES.forEach((name) => expect(cookies.has(name)).toBe(false));
  });

  it("does not retry a rejected token while its race winner may still land", async () => {
    signInWithDeadRefreshToken();

    for (let second = 0; second < 50; second++) {
      await visit();
      vi.advanceTimersByTime(1_000);
    }

    expect(refreshTokensSent).toEqual(["dead_refresh_token"]);
    SESSION_COOKIES.forEach((name) => expect(cookies.has(name)).toBe(true));
  });

  it("refreshes at once when a race winner's cookies replace the rejected token", async () => {
    signInWithDeadRefreshToken();
    await visit();
    cookies.set("refresh_token", "winner_refresh_token");
    tokenResponse = () =>
      Response.json({
        access_token: expiredJwt(),
        id_token: expiredJwt(),
        refresh_token: "next_refresh_token",
      });

    await visit();

    expect(refreshTokensSent).toEqual([
      "dead_refresh_token",
      "winner_refresh_token",
    ]);
    expect(cookies.get("refresh_token")).toBe("next_refresh_token");
  });

  it("keeps the session when a retry after the grace period cannot reach Kinde", async () => {
    signInWithDeadRefreshToken();
    await visit();
    vi.advanceTimersByTime(61_000);
    tokenResponse = () => {
      throw new TypeError("fetch failed");
    };

    await visit();

    SESSION_COOKIES.forEach((name) => expect(cookies.has(name)).toBe(true));
  });

  it("keeps the session when Kinde rate limits the refresh", async () => {
    signInWithDeadRefreshToken();
    tokenResponse = () => new Response(null, { status: 429 });

    await visit();

    SESSION_COOKIES.forEach((name) => expect(cookies.has(name)).toBe(true));
    expect(cookies.has("kinde_refresh_failed")).toBe(false);
  });

  it("does not sign out a slow request whose token this instance already rotated", async () => {
    signInWithDeadRefreshToken();
    await visit();
    vi.advanceTimersByTime(61_000);
    const beforeRotation = new Map(cookies);
    tokenResponse = () =>
      Response.json({
        access_token: expiredJwt(),
        id_token: expiredJwt(),
        refresh_token: "next_refresh_token",
      });
    await visit();
    // Past the single-flight success cache, so Kinde is asked again.
    vi.advanceTimersByTime(6_000);
    tokenResponse = invalidGrant;

    await visit("/", { freshInstance: false, sent: beforeRotation });

    expect(cookies.get("refresh_token")).toBe("next_refresh_token");
  });

  it.each(["not-a-marker", "HASH.not-a-time", "HASH.99999999999999"])(
    "ignores a marker it did not write (%s)",
    async (marker) => {
      signInWithDeadRefreshToken();
      await visit();
      const hash = cookies.get("kinde_refresh_failed")!.split(".")[0];
      cookies.set("kinde_refresh_failed", marker.replace("HASH", hash));

      await visit();

      expect(refreshTokensSent).toHaveLength(2);
      expect(cookies.has("refresh_token")).toBe(true);
    },
  );

  it("falls back to retrying where Web Crypto is not available", async () => {
    vi.stubGlobal("crypto", undefined);
    signInWithDeadRefreshToken();

    await visit();

    expect(cookies.has("kinde_refresh_failed")).toBe(false);
    expect(cookies.has("refresh_token")).toBe(true);
  });
});
