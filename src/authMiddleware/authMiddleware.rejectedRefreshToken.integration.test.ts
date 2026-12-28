// @vitest-environment node
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { NextRequest, NextResponse } from "next/server";

const requestCookies = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock("next/headers", () => ({
  cookies: async () => requestCookies.current,
}));

/**
 * Real middleware, single-flight, stale guard and TypeScript SDK: only the
 * network is stubbed. `startServer` loads the modules again, so each server has
 * its own module state, like the instances of a serverless host.
 */
const SITE = "https://app.example.com";
const SESSION_COOKIES = ["access_token", "id_token", "refresh_token"];
const MARKER = "kinde_refresh_failed";
const PUBLIC = "/";
const PROTECTED = "/dashboard";

type Cookies = Map<string, string>;
type Server = (req: NextRequest) => Promise<NextResponse>;

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const encode = (value: object | string) =>
  new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value),
  );

let signingKeys: object[];
let expiredJwt: string;

/** Protected paths check the signature, so the expired token is a real one. */
const createExpiredJwt = async () => {
  const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const keys = await crypto.subtle.generateKey(
    {
      ...algorithm,
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  signingKeys = [{ ...jwk, kid: "k", use: "sig", alg: "RS256" }];

  const content = [
    { alg: "RS256", typ: "JWT", kid: "k" },
    { iss: "https://example.kinde.com", sub: "kp_1", exp: 1 },
  ]
    .map((part) => base64Url(encode(part)))
    .join(".");
  const signature = await crypto.subtle.sign(
    algorithm,
    keys.privateKey,
    encode(content),
  );
  expiredJwt = `${content}.${base64Url(new Uint8Array(signature))}`;
};

const invalidGrant = () =>
  Response.json({ error: "invalid_grant" }, { status: 400 });

const rotatedTokens = () =>
  Response.json({
    access_token: expiredJwt,
    id_token: expiredJwt,
    refresh_token: "next_refresh_token",
  });

const startServer = async (): Promise<Server> => {
  vi.resetModules();
  const { withAuth } = await import("./authMiddleware");
  return withAuth({ publicPaths: [PUBLIC] }) as unknown as Server;
};

describe("authMiddleware with a rejected refresh token", () => {
  let browser: Cookies;
  let tokenResponse: () => Response | Promise<Response>;
  let refreshTokensSent: (string | null)[];

  const send = async (
    server: Server,
    {
      path = PUBLIC,
      cookies = browser,
      headers = {},
    }: {
      path?: string;
      cookies?: Cookies;
      headers?: Record<string, string>;
    } = {},
  ) => {
    const req = new NextRequest(new URL(path, SITE), {
      headers: {
        ...headers,
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      },
    });
    requestCookies.current = req.cookies;
    return server(req);
  };

  /** Apply a response's cookies, as the browser does when it arrives. */
  const receive = (res: NextResponse) => {
    res.cookies.getAll().forEach(({ name, value, maxAge }) => {
      if (maxAge === 0) browser.delete(name);
      else browser.set(name, value);
    });
    return res;
  };

  const visit = async (server: Server, options?: Parameters<typeof send>[1]) =>
    receive(await send(server, options));

  const expectSignedIn = (signedIn: boolean) =>
    expect(SESSION_COOKIES.map((name) => browser.has(name))).toEqual(
      SESSION_COOKIES.map(() => signedIn),
    );

  beforeAll(async () => {
    await createExpiredJwt();
    // The first load is slow; keep it out of the first test's time limit.
    await startServer();
  }, 60_000);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubEnv("KINDE_ISSUER_URL", "https://example.kinde.com");
    vi.stubEnv("KINDE_CLIENT_ID", "client");
    vi.stubEnv("KINDE_CLIENT_SECRET", "s".repeat(50));
    vi.stubEnv("KINDE_SITE_URL", SITE);
    browser = new Map([
      ["access_token", expiredJwt],
      ["id_token", expiredJwt],
      ["refresh_token", "old_refresh_token"],
    ]);
    refreshTokensSent = [];
    tokenResponse = invalidGrant;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        if (!String(url).includes("/oauth2/token")) {
          return Response.json({ keys: signingKeys });
        }
        refreshTokensSent.push(
          new URLSearchParams(String(init?.body)).get("refresh_token"),
        );
        return tokenResponse();
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  describe.each([
    ["public", PUBLIC],
    ["protected", PROTECTED],
  ])("on a %s path", (_kind, path) => {
    it("asks once a minute at most, then signs out, when each request reaches a new server", async () => {
      const start = Date.now();
      for (const second of [0, 3, 30, 59]) {
        vi.setSystemTime(start + second * 1_000);
        await visit(await startServer(), { path });
      }
      expect(refreshTokensSent).toHaveLength(1);
      expectSignedIn(true);

      vi.setSystemTime(start + 60_000);
      await visit(await startServer(), { path });

      expect(refreshTokensSent).toHaveLength(2);
      expectSignedIn(false);
      expect(browser.has(MARKER)).toBe(false);
    });

    it("signs out within seconds when one server handles every request", async () => {
      const server = await startServer();

      await visit(server, { path });
      vi.advanceTimersByTime(1_000);
      await visit(server, { path });
      expect(refreshTokensSent).toHaveLength(1);
      expectSignedIn(true);

      vi.advanceTimersByTime(2_000);
      await visit(server, { path });

      expect(refreshTokensSent).toHaveLength(2);
      expectSignedIn(false);
    });
  });

  it("answers a protected path the same way whether or not it asks Kinde", async () => {
    const api = { path: PROTECTED, headers: { accept: "application/json" } };

    for (let visits = 0; visits < 2; visits++) {
      const page = await visit(await startServer(), { path: PROTECTED });
      expect(page.headers.get("location")).toContain("/api/auth/login");
      expect((await visit(await startServer(), api)).status).toBe(401);
    }

    expect(refreshTokensSent).toHaveLength(1);
  });

  it.each([
    ["several servers", 60_000, startServer],
    ["one server", 2_000, undefined],
  ])(
    "keeps a sign-in in another tab when it signs out (%s)",
    async (_servers, wait, nextServer) => {
      const server = await startServer();
      await visit(server);
      browser.set("ac-state-key", "state");
      browser.set("post_login_redirect_url", PROTECTED);
      vi.advanceTimersByTime(wait);

      await visit(nextServer ? await nextServer() : server);

      expectSignedIn(false);
      expect(browser.get("ac-state-key")).toBe("state");
      expect(browser.get("post_login_redirect_url")).toBe(PROTECTED);
    },
  );

  it("does not ask again for protected links prefetched from a public page", async () => {
    await visit(await startServer());
    await Promise.all(
      Array.from({ length: 3 }, async () =>
        send(await startServer(), { path: PROTECTED }),
      ),
    );

    expect(refreshTokensSent).toHaveLength(1);
  });

  it("uses this server's own refresh when that response never reached the browser", async () => {
    const [first, second] = [await startServer(), await startServer()];
    tokenResponse = rotatedTokens;
    await send(first);
    tokenResponse = invalidGrant;
    await visit(second);
    expect(browser.has(MARKER)).toBe(true);

    vi.advanceTimersByTime(3_000);
    await visit(first);

    expect(refreshTokensSent).toHaveLength(2);
    expect(browser.get("refresh_token")).toBe("next_refresh_token");
  });

  it("joins this server's refresh that is still running", async () => {
    const [first, second] = [await startServer(), await startServer()];
    let finish!: () => void;
    tokenResponse = () =>
      new Promise((resolve) => {
        finish = () => resolve(rotatedTokens());
      });
    const slow = send(first);
    await vi.waitFor(() => expect(refreshTokensSent).toHaveLength(1));
    tokenResponse = invalidGrant;
    await visit(second);

    const joined = send(first);
    // Let the request reach the running refresh before it finishes.
    await new Promise((resolve) => setTimeout(resolve, 20));
    finish();
    receive(await joined);
    await slow;

    expect(refreshTokensSent).toHaveLength(2);
    expect(browser.get("refresh_token")).toBe("next_refresh_token");
  });

  it("refreshes at once when another refresh token replaces the rejected one", async () => {
    await visit(await startServer());
    browser.set("refresh_token", "winner_refresh_token");
    tokenResponse = rotatedTokens;

    await visit(await startServer());

    expect(refreshTokensSent).toEqual([
      "old_refresh_token",
      "winner_refresh_token",
    ]);
    expect(browser.get("refresh_token")).toBe("next_refresh_token");
  });

  it("does not sign out a slow request whose token this server already rotated", async () => {
    await visit(await startServer());
    vi.advanceTimersByTime(60_000);
    const beforeRotation = new Map(browser);
    const server = await startServer();
    tokenResponse = rotatedTokens;
    await visit(server);
    // Past the single-flight success cache, so Kinde is asked again.
    vi.advanceTimersByTime(6_000);
    tokenResponse = invalidGrant;

    await visit(server, { cookies: beforeRotation });

    expect(refreshTokensSent).toHaveLength(3);
    expect(browser.get("refresh_token")).toBe("next_refresh_token");
  });

  it.each([
    ["the network fails", () => Promise.reject(new TypeError("fetch failed"))],
    [
      "the reply is a 429 with no body",
      () => new Response(null, { status: 429 }),
    ],
  ])("keeps the session when %s", async (_case, response) => {
    tokenResponse = response;
    await visit(await startServer());
    expectSignedIn(true);
    expect(browser.has(MARKER)).toBe(false);

    tokenResponse = invalidGrant;
    await visit(await startServer());
    vi.advanceTimersByTime(60_000);
    tokenResponse = response;
    await visit(await startServer());

    expect(refreshTokensSent).toHaveLength(3);
    expectSignedIn(true);
  });

  describe("marker cookie", () => {
    it("holds no token and lasts a day, with the session cookies' protections", async () => {
      vi.stubEnv("KINDE_COOKIE_DOMAIN", ".example.com");

      const res = await send(await startServer());

      const marker = res.cookies.get(MARKER)!;
      expect(marker).toMatchObject({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        domain: ".example.com",
        maxAge: 24 * 60 * 60,
      });
      expect(marker.value).toMatch(/^[0-9a-f]{64}\.\d+$/);
    });

    it.each(["not-a-marker", "HASH.not-a-time", "HASH.99999999999999"])(
      "is ignored when the SDK did not write it (%s)",
      async (value) => {
        await visit(await startServer());
        const hash = browser.get(MARKER)!.split(".")[0];
        browser.set(MARKER, value.replace("HASH", hash));

        await visit(await startServer());

        expect(refreshTokensSent).toHaveLength(2);
        expectSignedIn(true);
      },
    );

    it("is not used where Web Crypto is not available", async () => {
      vi.stubGlobal("crypto", undefined);

      await visit(await startServer());
      await visit(await startServer());

      expect(browser.has(MARKER)).toBe(false);
      expect(refreshTokensSent).toHaveLength(2);
      expectSignedIn(true);
    });
  });
});
