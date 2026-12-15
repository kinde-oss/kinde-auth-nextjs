import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../config/index", () => ({
  config: {
    apiPath: "/api/auth",
    redirectURL: "https://app.example.com",
    postLoginRedirectURL: undefined as string | undefined,
    postLoginAllowedURLRegex: undefined as string | undefined,
    cookieDomain: undefined as string | undefined,
    isDebugMode: false,
  },
  routes: {
    login: "login",
  },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    set: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
  })),
}));

import { config } from "../config/index";
import { callback } from "./callback";

const fakeJwt = (payload: Record<string, unknown>) => {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `hdr.${body}.sig`;
};

const makeRouterClient = ({
  search = "",
  sessionItems = {} as Record<string, unknown>,
  afterExchange,
}: {
  search?: string;
  sessionItems?: Record<string, unknown>;
  afterExchange?: Record<string, unknown>;
} = {}) => {
  const searchParams = new URLSearchParams(search);
  const session = new Map<string, unknown>(Object.entries(sessionItems));

  return {
    clientConfig: { siteUrl: "https://app.example.com" },
    getSearchParam: (name: string) => searchParams.get(name),
    getUrl: () =>
      new URL(`https://app.example.com/api/auth/kinde_callback?${search}`),
    sessionManager: {
      getSessionItem: vi.fn(async (key: string) => session.get(key) ?? null),
      setSessionItem: vi.fn(async (key: string, value: unknown) => {
        session.set(key, value);
      }),
      removeSessionItem: vi.fn(async (key: string) => {
        session.delete(key);
      }),
    },
    kindeClient: {
      handleRedirectToApp: vi.fn(async () => {
        if (afterExchange) {
          for (const [key, value] of Object.entries(afterExchange)) {
            session.set(key, value);
          }
        }
      }),
    },
    redirect: vi.fn((url: string) => ({ redirected: url })),
    json: vi.fn((body: unknown, init?: { status?: number }) => ({
      body,
      init,
    })),
    _session: session,
  };
};

describe("callback — step-up terminal errors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the session and returns to returnTo with error query on unmet_authentication_requirements", async () => {
    const routerClient = makeRouterClient({
      search:
        "error=unmet_authentication_requirements&error_description=No+passkey&state=abc",
      sessionItems: {
        "ac-state-key": "abc",
        access_token: "existing.access",
        refresh_token: "existing.refresh",
        post_login_redirect_url: "/payouts",
        step_up_acr: "phr",
        step_up_max_age: "0",
      },
    });

    await callback(routerClient as never);

    expect(routerClient.kindeClient.handleRedirectToApp).not.toHaveBeenCalled();
    expect(routerClient._session.has("access_token")).toBe(true);
    expect(routerClient._session.has("refresh_token")).toBe(true);
    expect(routerClient._session.has("step_up_acr")).toBe(false);
    expect(routerClient._session.has("ac-state-key")).toBe(false);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.origin + url.pathname).toBe("https://app.example.com/payouts");
    expect(url.searchParams.get("error")).toBe(
      "unmet_authentication_requirements",
    );
    expect(url.searchParams.get("error_description")).toBe("No passkey");
    expect(url.searchParams.get("acr")).toBe("phr");
    expect(url.searchParams.get("max_age")).toBe("0");
  });

  it("does not restart login on login_required during step-up", async () => {
    const routerClient = makeRouterClient({
      search: "error=login_required&state=abc",
      sessionItems: {
        "ac-state-key": "abc",
        access_token: "existing.access",
        post_login_redirect_url: "/settings",
        step_up_acr: "mfa",
        step_up_started_at: String(Math.floor(Date.now() / 1000)),
      },
    });

    await callback(routerClient as never);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    expect(redirected).not.toContain("/api/auth/login");
    expect(redirected).toContain("error=login_required");
    expect(redirected).toContain("/settings");
  });

  it("redirects to login on login_required when no step-up was started", async () => {
    const routerClient = makeRouterClient({
      search: "error=login_required&state=abc",
      sessionItems: {
        "ac-state-key": "abc",
        access_token: "existing.access",
        post_login_redirect_url: "/settings",
      },
    });

    await callback(routerClient as never);

    expect(routerClient.redirect).toHaveBeenCalledWith(
      "https://app.example.com/api/auth/login?state=abc",
    );
  });

  it("sends cold-start ACR failures to the site root, not the protected return URL", async () => {
    const routerClient = makeRouterClient({
      search: "error=unmet_authentication_requirements&state=abc",
      sessionItems: {
        "ac-state-key": "abc",
        post_login_redirect_url: "/payouts",
        step_up_acr: "mfa",
      },
    });

    await callback(routerClient as never);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("error")).toBe(
      "unmet_authentication_requirements",
    );
    expect(url.searchParams.get("acr")).toBe("mfa");
  });

  it("ignores step-up errors when OAuth state does not match", async () => {
    const routerClient = makeRouterClient({
      search: "error=unmet_authentication_requirements&state=attacker",
      sessionItems: {
        "ac-state-key": "real-state",
        access_token: "existing.access",
        post_login_redirect_url: "/payouts",
        step_up_acr: "mfa",
        step_up_started_at: String(Math.floor(Date.now() / 1000)),
      },
    });

    await callback(routerClient as never);

    expect(routerClient.redirect).toHaveBeenCalledWith(
      "https://app.example.com",
    );
    expect(routerClient._session.has("access_token")).toBe(true);
    // Markers must stay so a forged error cannot disable the real exchange.
    expect(routerClient._session.has("step_up_acr")).toBe(true);
  });

  it("still redirects other errors to login", async () => {
    const routerClient = makeRouterClient({
      search: "error=access_denied&state=abc",
      sessionItems: { "ac-state-key": "abc" },
    });

    await callback(routerClient as never);

    expect(routerClient.redirect).toHaveBeenCalledWith(
      "https://app.example.com/api/auth/login?state=abc",
    );
  });
});

describe("callback — post-exchange step-up validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    config.postLoginAllowedURLRegex = undefined;
    config.postLoginRedirectURL = undefined;
  });

  it("restores prior AT/IT/payloads, keeps new RT, and allows relative returnTo against absolute regex", async () => {
    config.postLoginAllowedURLRegex = "^https://app\\.example\\.com/";
    const now = Math.floor(Date.now() / 1000);
    // Same verified sub so a rotated RT is retained after rollback.
    const previousAccess = fakeJwt({ sub: "user-1" });
    const previousId = fakeJwt({ sub: "user-1", acr: null });
    const weakToken = fakeJwt({ sub: "user-1", acr: null, auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: previousAccess,
        id_token: previousId,
        refresh_token: "previous.refresh",
        access_token_payload: { sub: "user-1" },
        id_token_payload: { sub: "user-1", acr: null },
        user: { id: "kp_prev" },
        // Relative path must still match an absolute allowlist after resolve.
        post_login_redirect_url: "/payouts",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 30),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
        access_token_payload: { sub: "user-1" },
        id_token_payload: { sub: "user-1", acr: null },
        user: { id: "kp_prev" },
      },
    });

    await callback(routerClient as never);

    expect(routerClient._session.get("access_token")).toBe(previousAccess);
    expect(routerClient._session.get("id_token")).toBe(previousId);
    expect(routerClient._session.get("access_token_payload")).toEqual({
      sub: "user-1",
    });
    expect(routerClient._session.get("user")).toEqual({ id: "kp_prev" });
    // Keep rotated refresh token when subjects match.
    expect(routerClient._session.get("refresh_token")).toBe("new.refresh");
    expect(routerClient._session.has("step_up_acr")).toBe(false);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.pathname).toBe("/payouts");
    expect(url.searchParams.get("error")).toBe(
      "unmet_authentication_requirements",
    );
  });

  it("restores previous RT when prior session is refresh-only (unverified subject)", async () => {
    const now = Math.floor(Date.now() / 1000);
    const weakToken = fakeJwt({ sub: "user-2", auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        refresh_token: "previous.refresh",
        post_login_redirect_url: "/home",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 10),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    expect(routerClient._session.get("refresh_token")).toBe("previous.refresh");
    expect(routerClient._session.has("access_token")).toBe(false);
  });

  it("rejects disallowed returnTo on context failure (open-redirect guard)", async () => {
    config.postLoginAllowedURLRegex = "^https://app\\.example\\.com/";
    const now = Math.floor(Date.now() / 1000);
    const weakToken = fakeJwt({ auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: "previous.access",
        refresh_token: "previous.refresh",
        post_login_redirect_url: "https://evil.example/phish",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 10),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.origin).toBe("https://app.example.com");
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("error")).toBe(
      "unmet_authentication_requirements",
    );
  });

  it("rejects path-traversal returnTo that only matches the allowlist before normalization", async () => {
    config.postLoginAllowedURLRegex = "^https://portal\\.example\\.com/safe/";
    const now = Math.floor(Date.now() / 1000);
    const weakToken = fakeJwt({ auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: "previous.access",
        refresh_token: "previous.refresh",
        post_login_redirect_url: "https://portal.example.com/safe/../admin",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 10),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.origin).toBe("https://app.example.com");
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("error")).toBe(
      "unmet_authentication_requirements",
    );
  });

  it("allows origin-only returnTo when the allowlist omits the trailing slash", async () => {
    config.postLoginAllowedURLRegex = "^https://portal\\.example\\.com$";
    const now = Math.floor(Date.now() / 1000);
    const weakToken = fakeJwt({ auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: "previous.access",
        refresh_token: "previous.refresh",
        post_login_redirect_url: "https://portal.example.com",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 10),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.origin).toBe("https://portal.example.com");
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("error")).toBe(
      "unmet_authentication_requirements",
    );
  });

  it("rejects off-site returnTo that only matches a path-shaped allowlist", async () => {
    config.postLoginAllowedURLRegex = "^/payouts";
    const now = Math.floor(Date.now() / 1000);
    const weakToken = fakeJwt({ auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: "previous.access",
        refresh_token: "previous.refresh",
        post_login_redirect_url: "https://evil.example/payouts",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 10),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.origin).toBe("https://app.example.com");
    expect(url.pathname).toBe("/");
  });

  it("rejects protocol-relative returnTo", async () => {
    config.postLoginAllowedURLRegex = "^/payouts";
    const now = Math.floor(Date.now() / 1000);
    const weakToken = fakeJwt({ auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: "previous.access",
        refresh_token: "previous.refresh",
        post_login_redirect_url: "//evil.example/payouts",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 10),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    expect(new URL(redirected).origin).toBe("https://app.example.com");
    expect(new URL(redirected).pathname).toBe("/");
  });

  it("wipes new tokens on cold-start context failure", async () => {
    const now = Math.floor(Date.now() / 1000);
    const weakToken = fakeJwt({ auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        post_login_redirect_url: "/payouts",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 5),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
        user: { id: "kp_1" },
      },
    });

    await callback(routerClient as never);

    expect(routerClient._session.has("access_token")).toBe(false);
    expect(routerClient._session.has("id_token")).toBe(false);
    expect(routerClient._session.has("refresh_token")).toBe(false);
    // Do not removeSessionItem("user") — startsWith would wipe host cookies
    // like user_prefs. SDK exchange does not rely on a `user` session key.

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("error")).toBe(
      "unmet_authentication_requirements",
    );
  });

  it("still enforces context when step_up markers are past TTL (slow MFA)", async () => {
    const now = Math.floor(Date.now() / 1000);
    const strongToken = fakeJwt({ acr: "mfa", auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: "previous.access",
        refresh_token: "previous.refresh",
        post_login_redirect_url: "/home",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 20 * 60),
        step_up_attempt: JSON.stringify({ route: "/home", at: Date.now() }),
      },
      afterExchange: {
        access_token: strongToken,
        id_token: strongToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    expect(routerClient._session.get("access_token")).toBe(strongToken);
    expect(routerClient._session.get("refresh_token")).toBe("new.refresh");
    expect(routerClient._session.has("step_up_acr")).toBe(false);
    expect(routerClient._session.has("step_up_attempt")).toBe(false);
    expect(routerClient.redirect).toHaveBeenCalledWith(
      expect.stringContaining("/home"),
    );
  });

  it("keeps step_up_attempt when callback skew passes but standing maxAge would reject", async () => {
    const now = Math.floor(Date.now() / 1000);
    // 61s old: within callback ±30s skew for maxAge 60, outside standing gate.
    const borderlineToken = fakeJwt({
      sub: "user-1",
      acr: "mfa",
      auth_time: now - 61,
    });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: fakeJwt({ sub: "user-1" }),
        id_token: fakeJwt({ sub: "user-1" }),
        refresh_token: "previous.refresh",
        post_login_redirect_url: "/payouts",
        step_up_acr: "mfa",
        step_up_max_age: "60",
        step_up_started_at: String(now - 5),
        step_up_attempt: JSON.stringify({
          route: "/payouts",
          at: Date.now() - 2000,
        }),
      },
      afterExchange: {
        access_token: borderlineToken,
        id_token: borderlineToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    expect(routerClient._session.get("access_token")).toBe(borderlineToken);
    expect(routerClient._session.has("step_up_acr")).toBe(false);
    expect(routerClient._session.has("step_up_attempt")).toBe(true);
    expect(routerClient.redirect).toHaveBeenCalledWith(
      expect.stringContaining("/payouts"),
    );
  });

  it("rolls back when past-TTL markers remain and returned context is weak", async () => {
    const now = Math.floor(Date.now() / 1000);
    const previousAccess = fakeJwt({ sub: "user-1" });
    const previousId = fakeJwt({ sub: "user-1" });
    const weakToken = fakeJwt({ sub: "user-1", auth_time: now });

    const routerClient = makeRouterClient({
      search: "code=abc&state=xyz",
      sessionItems: {
        access_token: previousAccess,
        id_token: previousId,
        refresh_token: "previous.refresh",
        post_login_redirect_url: "/home",
        step_up_acr: "mfa",
        step_up_started_at: String(now - 20 * 60),
      },
      afterExchange: {
        access_token: weakToken,
        id_token: weakToken,
        refresh_token: "new.refresh",
      },
    });

    await callback(routerClient as never);

    expect(routerClient._session.get("access_token")).toBe(previousAccess);
    expect(routerClient._session.get("refresh_token")).toBe("new.refresh");
    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    expect(redirected).toContain("error=unmet_authentication_requirements");
  });

  it("validates exchanged tokens from Pages Router Set-Cookie (not stale req cookies)", async () => {
    const now = Math.floor(Date.now() / 1000);
    const strongToken = fakeJwt({ acr: "mfa", auth_time: now });
    const reqCookies = new Map<string, unknown>([
      ["access_token", "previous.weak"],
      ["id_token", "previous.weak"],
      ["refresh_token", "previous.refresh"],
      ["post_login_redirect_url", "/payouts"],
      ["step_up_acr", "mfa"],
      ["step_up_started_at", String(now - 5)],
    ]);
    let setCookie: string[] = [];

    const routerClient = {
      clientConfig: { siteUrl: "https://app.example.com" },
      getSearchParam: (name: string) =>
        new URLSearchParams("code=abc&state=xyz").get(name),
      getUrl: () =>
        new URL(
          "https://app.example.com/api/auth/kinde_callback?code=abc&state=xyz",
        ),
      // Pages Router: getSessionItem only sees request cookies.
      sessionManager: {
        getSessionItem: vi.fn(
          async (key: string) => reqCookies.get(key) ?? null,
        ),
        setSessionItem: vi.fn(async (key: string, value: unknown) => {
          const serialized =
            typeof value === "object" ? JSON.stringify(value) : String(value);
          setCookie = [
            ...setCookie.filter((c) => !c.startsWith(`${key}=`)),
            `${key}=${serialized}; Path=/; HttpOnly`,
          ];
        }),
        removeSessionItem: vi.fn(async (key: string) => {
          reqCookies.delete(key);
          setCookie = [
            ...setCookie.filter((c) => !c.startsWith(`${key}=`)),
            `${key}=; Path=/; Max-Age=0`,
          ];
        }),
      },
      res: {
        getHeader: (name: string) =>
          name === "Set-Cookie" ? setCookie : undefined,
        setHeader: (name: string, value: string | string[]) => {
          if (name === "Set-Cookie") {
            setCookie = Array.isArray(value)
              ? value.map(String)
              : [String(value)];
          }
        },
      },
      kindeClient: {
        handleRedirectToApp: vi.fn(
          async (session: {
            setSessionItem: (k: string, v: unknown) => Promise<void>;
          }) => {
            // Writes only to Set-Cookie via setSessionItem — req cookies stay stale.
            await session.setSessionItem("access_token", strongToken);
            await session.setSessionItem("id_token", strongToken);
            await session.setSessionItem("refresh_token", "new.refresh");
          },
        ),
      },
      redirect: vi.fn((url: string) => ({ redirected: url })),
      json: vi.fn(),
    };

    await callback(routerClient as never);

    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.pathname).toBe("/payouts");
    expect(url.searchParams.get("error")).toBeNull();
    // Must not have rolled back to previous weak tokens.
    expect(setCookie.some((c) => c.startsWith("access_token=hdr."))).toBe(true);
  });
});
