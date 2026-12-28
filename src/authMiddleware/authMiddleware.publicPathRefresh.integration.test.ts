// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const requestCookies = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("next/headers", () => ({
  cookies: async () => requestCookies.current,
}));

/**
 * Real middleware, single-flight and TypeScript SDK: only the network is
 * stubbed.
 */
const SITE = "https://app.example.com";
const STORED_REFRESH_TOKEN = "stored.refresh_token";

const encode = (value: object): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const EXPIRED_JWT = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ sub: "kp_1", exp: 1 })}.signature`;

describe("authMiddleware refresh requests on public paths", () => {
  let refreshTokensSent: string[];

  const visit = async (
    cookies: Record<string, string> = {},
  ): Promise<NextResponse> => {
    const { withAuth } = await import("./authMiddleware");
    const cookie = Object.entries(cookies)
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
    const req = new NextRequest(SITE, { headers: { cookie } });
    requestCookies.current = req.cookies;
    return withAuth({ publicPaths: ["/"] })(req);
  };

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("KINDE_ISSUER_URL", "https://example.kinde.com");
    vi.stubEnv("KINDE_CLIENT_ID", "client");
    vi.stubEnv("KINDE_CLIENT_SECRET", "s".repeat(50));
    vi.stubEnv("KINDE_SITE_URL", SITE);
    refreshTokensSent = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.includes("/oauth2/token")) {
          return Response.json({ keys: [] });
        }
        const token = new URLSearchParams(String(init?.body)).get(
          "refresh_token",
        );
        refreshTokensSent.push(String(token));
        // Kinde rejects a malformed refresh token before it looks it up.
        const error =
          token === STORED_REFRESH_TOKEN ? "invalid_grant" : "invalid_request";
        return Response.json({ error }, { status: 400 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("makes no request for a visitor who is not signed in", async () => {
    const res = await visit();

    expect(refreshTokensSent).toEqual([]);
    expect(res.headers.get("location")).toBeNull();
  });

  // If the expired tokens stay, a public page that calls isAuthenticated()
  // redirects to login instead of rendering signed out.
  it("clears an expired session that has no refresh token, without a request", async () => {
    const res = await visit({
      access_token: EXPIRED_JWT,
      id_token: EXPIRED_JWT,
    });

    expect(refreshTokensSent).toEqual([]);
    expect(res.headers.get("location")).toBeNull();
    for (const name of ["access_token", "id_token"]) {
      expect(res.cookies.get(name)).toMatchObject({ value: "", maxAge: 0 });
    }
  });

  it("still sends the refresh token of a visitor who has one", async () => {
    const res = await visit({
      access_token: EXPIRED_JWT,
      id_token: EXPIRED_JWT,
      refresh_token: STORED_REFRESH_TOKEN,
    });

    expect(refreshTokensSent).toEqual([STORED_REFRESH_TOKEN]);
    expect(res.cookies.get("access_token")).toBeUndefined();
  });
});
