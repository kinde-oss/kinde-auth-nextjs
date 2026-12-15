import { describe, it, expect, vi, beforeEach } from "vitest";

// Token payload the mocked SDK client reads claims from.
const h = vi.hoisted(() => ({ payload: {} as Record<string, unknown> }));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (
      body: unknown,
      init: { status: number; headers?: Record<string, string> },
    ) => ({
      status: init.status,
      body,
      headers: init.headers,
    }),
  },
}));

vi.mock("../../src/config/index", () => ({
  config: {
    isDebugMode: false,
    apiPath: "/api/auth",
    redirectURL: "http://localhost:3000",
    issuerURL: "https://example.kinde.com",
  },
  routes: { login: "login", stepUp: "step_up" },
}));

const headerMocks = vi.hoisted(() => ({
  get: vi.fn((_name: string): string | null => null),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: vi.fn().mockReturnValue(undefined),
    set: vi.fn(),
  })),
  headers: vi.fn(async () => ({
    get: headerMocks.get,
  })),
}));

vi.mock("@kinde/js-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@kinde/js-utils")>();
  return {
    ...actual,
    isStepUpSupported: vi.fn().mockResolvedValue(true),
    buildStepUpChallenge: actual.buildStepUpChallenge,
  };
});

vi.mock("../../src/session/sessionManager", () => ({
  sessionManager: vi.fn().mockResolvedValue({}),
}));

// Mirrors the claim helpers of @kinde-oss/kinde-typescript-sdk.
vi.mock("../../src/session/kindeServerClient", () => ({
  kindeClient: {
    getClaimValue: async (_s: unknown, claim: string) =>
      h.payload[claim] ?? null,
    getPermission: async (_s: unknown, name: string) => ({
      orgCode: h.payload.org_code ?? null,
      isGranted: ((h.payload.permissions as string[]) ?? []).includes(name),
    }),
    getPermissions: async () => ({
      permissions: h.payload.permissions ?? null,
      orgCode: h.payload.org_code ?? null,
    }),
  },
}));

// Real session helpers, so the protect helpers are exercised against the
// actual return shapes of getPermission / getPermissions.
const sessionMocks = vi.hoisted(() => ({
  hasAuthenticationContext: vi.fn(async () => true),
  isAuthenticated: vi.fn(async () => true),
}));

vi.mock("../../src/session/index", async () => {
  const { getPermissionFactory } =
    await import("../../src/session/getPermission");
  const { getPermissionsFactory } =
    await import("../../src/session/getPermissions");
  const { getRolesFactory } = await import("../../src/session/getRoles");
  return {
    getKindeServerSession: () => ({
      isAuthenticated: sessionMocks.isAuthenticated,
      getPermission: getPermissionFactory(),
      getPermissions: getPermissionsFactory(),
      getRoles: getRolesFactory(),
      hasAuthenticationContext: sessionMocks.hasAuthenticationContext,
    }),
  };
});

import { protectApi, protectPage } from "../../src/handlers/protect";

const callApi = (permissions: string | string[]) =>
  protectApi(async () => "HANDLER", { permissions })({} as Request);

const callPage = async (permissions: string | string[]) => {
  try {
    return await protectPage(() => "PAGE", { permissions })({});
  } catch (error) {
    return (error as Error).message.startsWith("REDIRECT")
      ? "REDIRECT"
      : `ERROR ${(error as Error).message}`;
  }
};

const deniedTokens: [string, Record<string, unknown>][] = [
  ["standard token without the permission", { permissions: ["read:x"] }],
  ["token with no permission claims", {}],
  [
    "hasura token without the permission",
    { "x-hasura-permissions": ["read:x"] },
  ],
  ["hasura token with an empty list", { "x-hasura-permissions": [] }],
  [
    "token with both claims, neither granting it",
    { permissions: ["read:x"], "x-hasura-permissions": ["read:x"] },
  ],
];

const grantedTokens: [string, Record<string, unknown>][] = [
  ["standard token with the permission", { permissions: ["admin:all"] }],
  [
    "hasura token with the permission",
    { "x-hasura-permissions": ["admin:all"] },
  ],
];

describe.each([
  ["string", "admin:all"],
  ["array", ["admin:all", "other:thing"]],
] as [string, string | string[]][])(
  "protect helpers with a %s permission requirement",
  (_form, required) => {
    beforeEach(() => {
      process.env.KINDE_SITE_URL = "http://localhost:3000";
      sessionMocks.isAuthenticated.mockResolvedValue(true);
      sessionMocks.hasAuthenticationContext.mockResolvedValue(true);
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it.each(deniedTokens)("denies a %s", async (_name, payload) => {
      h.payload = payload;
      expect(await callApi(required)).toMatchObject({ status: 403 });
      expect(await callPage(required)).toBe("REDIRECT");
    });

    it.each(grantedTokens)("allows a %s", async (_name, payload) => {
      h.payload = payload;
      expect(await callApi(required)).toBe("HANDLER");
      expect(await callPage(required)).toBe("PAGE");
    });
  },
);

describe("protect helpers — step-up", () => {
  beforeEach(async () => {
    process.env.KINDE_SITE_URL = "http://localhost:3000";
    sessionMocks.isAuthenticated.mockResolvedValue(true);
    sessionMocks.hasAuthenticationContext.mockResolvedValue(true);
    headerMocks.get.mockReset();
    headerMocks.get.mockReturnValue(null);
    const { cookies } = await import("next/headers");
    vi.mocked(cookies).mockResolvedValue({
      get: vi.fn().mockReturnValue(undefined),
      set: vi.fn(),
    } as never);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("protectApi returns WWW-Authenticate challenge when context is unmet", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(false);
    h.payload = { permissions: [] };

    const result = (await protectApi(async () => "HANDLER", {
      acr: "mfa",
      maxAge: 300,
    })(new Request("http://localhost:3000/api/orders"))) as {
      status: number;
      body: { error: string };
      headers: Record<string, string>;
    };

    expect(result.status).toBe(401);
    expect(result.body.error).toBe("insufficient_user_authentication");
    expect(result.headers["WWW-Authenticate"]).toContain(
      "insufficient_user_authentication",
    );
    expect(result.headers["WWW-Authenticate"]).toContain("mfa");
    expect(result.headers["Access-Control-Expose-Headers"]).toBe(
      "WWW-Authenticate",
    );
  });

  it("protectApi returns 403 after a recent attempt matching postLoginRedirectURL", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(false);
    const { cookies } = await import("next/headers");
    vi.mocked(cookies).mockResolvedValue({
      get: vi.fn().mockReturnValue({
        value: JSON.stringify({
          route: "/payouts",
          at: Date.now() - 1000,
        }),
      }),
      set: vi.fn(),
    } as never);

    const result = (await protectApi(async () => "HANDLER", {
      acr: "mfa",
      postLoginRedirectURL: "/payouts",
    })(new Request("http://localhost:3000/api/payouts"))) as {
      status: number;
      body: { error: string; statusCode?: number };
      headers: Record<string, string>;
    };

    expect(result.status).toBe(403);
    expect(result.body.statusCode).toBe(403);
    expect(result.body.error).toBe("insufficient_user_authentication");
    expect(result.headers["WWW-Authenticate"]).toContain(
      "insufficient_user_authentication",
    );
  });

  it("protectApi returns 403 after a recent attempt matching request pathname", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(false);
    const { cookies } = await import("next/headers");
    vi.mocked(cookies).mockResolvedValue({
      get: vi.fn().mockReturnValue({
        value: JSON.stringify({
          route: "/api/orders",
          at: Date.now() - 500,
        }),
      }),
      set: vi.fn(),
    } as never);

    const result = (await protectApi(async () => "HANDLER", {
      acr: "mfa",
    })(new Request("http://localhost:3000/api/orders"))) as {
      status: number;
      body: { error: string };
    };

    expect(result.status).toBe(403);
    expect(result.body.error).toBe("insufficient_user_authentication");
  });

  it("protectPage redirects to step_up when context is unmet", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(false);

    const outcome = await (async () => {
      try {
        return await protectPage(() => "PAGE", {
          acr: "mfa",
          postLoginRedirectURL: "/payouts",
        })({});
      } catch (error) {
        return (error as Error).message;
      }
    })();

    expect(outcome).toMatch(/^REDIRECT /);
    expect(outcome).toContain("/api/auth/step_up");
    expect(outcome).toContain("acr=mfa");
    expect(outcome).toContain("post_login_redirect_url");
  });

  it("protectPage uses trusted x-url for returnTo when postLoginRedirectURL is omitted", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(false);
    headerMocks.get.mockImplementation((name: string) =>
      name === "x-url" ? "/settings?tab=security&state=pending" : null,
    );

    const outcome = await (async () => {
      try {
        return await protectPage(() => "PAGE", { acr: "mfa" })({});
      } catch (error) {
        return (error as Error).message;
      }
    })();

    expect(outcome).toMatch(/^REDIRECT /);
    expect(outcome).toContain("/api/auth/step_up");
    expect(decodeURIComponent(outcome)).toContain(
      "/settings?tab=security&state=pending",
    );
  });

  it("protectPage ignores Referer when resolving step-up returnTo", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(false);
    headerMocks.get.mockImplementation((name: string) =>
      name === "referer" ? "http://localhost:3000/billing/plans" : null,
    );

    const outcome = await (async () => {
      try {
        return await protectPage(() => "PAGE", { acr: "mfa" })({});
      } catch (error) {
        return (error as Error).message;
      }
    })();

    expect(outcome).toMatch(/^REDIRECT /);
    expect(outcome).toContain("/api/auth/step_up");
    expect(decodeURIComponent(outcome)).not.toContain("/billing/plans");
  });

  it("protectPage without acr does not invent post_login_redirect_url from headers", async () => {
    sessionMocks.isAuthenticated.mockResolvedValue(false);
    headerMocks.get.mockImplementation((name: string) =>
      name === "x-url"
        ? "/from-header"
        : name === "referer"
          ? "http://localhost:3000/from-referer"
          : null,
    );

    const outcome = await (async () => {
      try {
        return await protectPage(() => "PAGE", {})({});
      } catch (error) {
        return (error as Error).message;
      }
    })();

    expect(outcome).toMatch(/^REDIRECT /);
    expect(outcome).toContain("/api/auth/login");
    expect(outcome).not.toContain("post_login_redirect_url");
    expect(outcome).not.toContain("from-referer");
    expect(outcome).not.toContain("from-header");
  });

  it("protectPage same-route fallback escapes to site root with error", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(false);
    const { cookies } = await import("next/headers");
    vi.mocked(cookies).mockResolvedValue({
      get: vi.fn().mockReturnValue({
        value: JSON.stringify({
          route: "/payouts",
          at: Date.now() - 1000,
        }),
      }),
      set: vi.fn(),
    } as never);

    const outcome = await (async () => {
      try {
        return await protectPage(() => "PAGE", {
          acr: "mfa",
          postLoginRedirectURL: "/payouts",
          stepUpFallbackPath: "/payouts",
        })({});
      } catch (error) {
        return (error as Error).message;
      }
    })();

    expect(outcome).toMatch(/^REDIRECT /);
    const redirected = outcome.replace(/^REDIRECT /, "");
    const url = new URL(redirected);
    expect(url.pathname).toBe("/");
    expect(url.searchParams.get("error")).toBe(
      "unmet_authentication_requirements",
    );
    expect(outcome).not.toContain("/api/auth/step_up");
  });

  it("protectPage returns a terminal error when the protected route is already /", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(false);
    const { cookies } = await import("next/headers");
    vi.mocked(cookies).mockResolvedValue({
      get: vi.fn().mockReturnValue({
        value: JSON.stringify({
          route: "/",
          at: Date.now() - 1000,
        }),
      }),
      set: vi.fn(),
    } as never);

    await expect(
      protectPage(() => "PAGE", {
        acr: "mfa",
        postLoginRedirectURL: "/",
        stepUpFallbackPath: "/",
      })({}),
    ).rejects.toThrow(/stepUpFallbackPath/);
  });

  it("protectApi allows the handler when context is met", async () => {
    sessionMocks.hasAuthenticationContext.mockResolvedValue(true);
    const result = await protectApi(async () => "HANDLER", { acr: "mfa" })(
      {} as Request,
    );
    expect(result).toBe("HANDLER");
  });

  it("rejects non-positive standing maxAge on protect helpers", async () => {
    await expect(protectPage(() => "PAGE", { maxAge: 0 })({})).rejects.toThrow(
      /positive integer/,
    );
    await expect(
      protectApi(async () => "HANDLER", { maxAge: 0 })({} as Request),
    ).rejects.toThrow(/positive integer/);
    await expect(
      protectPage(() => "PAGE", { maxAge: 0.5 })({}),
    ).rejects.toThrow(/positive integer/);
  });
});
