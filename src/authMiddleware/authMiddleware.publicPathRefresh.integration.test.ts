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

describe("authMiddleware refresh requests on public paths", () => {
  let refreshTokensSent: (string | null)[];

  const visit = async (cookie = ""): Promise<NextResponse> => {
    const { withAuth } = await import("./authMiddleware");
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
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        refreshTokensSent.push(
          new URLSearchParams(String(init?.body)).get("refresh_token"),
        );
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("makes no request and sets no cookies for a visitor who is not signed in", async () => {
    const res = await visit();

    expect(refreshTokensSent).toEqual([]);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("still sends the refresh token of a visitor who has one", async () => {
    await visit("refresh_token=stored_refresh_token");

    expect(refreshTokensSent).toEqual(["stored_refresh_token"]);
  });
});
