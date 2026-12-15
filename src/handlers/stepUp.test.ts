import { describe, it, expect, vi, beforeEach } from "vitest";

const mockIsStepUpSupported = vi.hoisted(() => vi.fn(async () => true));

const cookieStoreMock = vi.hoisted(() => ({
  set: vi.fn(),
  get: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStoreMock),
}));

vi.mock("../utils/getHeaders", () => ({
  getHeaders: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock("../utils/isPreFetch", () => ({
  isPreFetch: vi.fn().mockReturnValue(false),
}));

const configMock = vi.hoisted(() => ({
  apiPath: "/api/auth",
  postLoginRedirectURL: undefined as string | undefined,
  redirectURL: "https://app.example.com",
  issuerURL: "https://example.kinde.com",
  cookieDomain: undefined as string | undefined,
  isDebugMode: false,
}));

vi.mock("../config/index", () => ({
  config: configMock,
  routes: {
    login: "login",
    stepUp: "step_up",
  },
}));

vi.mock("@kinde/js-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@kinde/js-utils")>();
  return {
    ...actual,
    isStepUpSupported: mockIsStepUpSupported,
  };
});

import { stepUp } from "./stepUp";
import { isPreFetch } from "../utils/isPreFetch";

const mockIsPreFetch = vi.mocked(isPreFetch);

const makeRouterClient = ({
  search = "",
  accessToken = "access.token",
  refreshToken = null as string | null,
}: {
  search?: string;
  accessToken?: string | null;
  refreshToken?: string | null;
} = {}) => {
  const searchParams = new URLSearchParams(search);
  const session = new Map<string, unknown>();
  if (accessToken) session.set("access_token", accessToken);
  if (refreshToken) session.set("refresh_token", refreshToken);

  return {
    req: {},
    clientConfig: { siteUrl: "https://app.example.com" },
    searchParams,
    getSearchParam: (name: string) => searchParams.get(name),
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
      login: vi
        .fn()
        .mockResolvedValue(
          new URL("https://example.kinde.com/oauth2/auth?step=1"),
        ),
    },
    redirect: vi.fn((url: string) => ({ redirected: url })),
    noContent: vi.fn(() => new Response(null, { status: 204 })),
    _session: session,
  };
};

describe("stepUp handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsPreFetch.mockReturnValue(false);
    mockIsStepUpSupported.mockResolvedValue(true);
    cookieStoreMock.set.mockClear();
    configMock.postLoginRedirectURL = undefined;
  });

  it("returns noContent for prefetch requests", async () => {
    mockIsPreFetch.mockReturnValue(true);
    const routerClient = makeRouterClient({ search: "acr=mfa" });

    const result = await stepUp(routerClient as never);

    expect(routerClient.noContent).toHaveBeenCalledOnce();
    expect(result).toBeInstanceOf(Response);
    expect(routerClient.kindeClient.login).not.toHaveBeenCalled();
  });

  it("requires acr or maxAge", async () => {
    const routerClient = makeRouterClient();
    await expect(stepUp(routerClient as never)).rejects.toThrow(
      "stepUp requires acr or maxAge.",
    );
  });

  it("rejects prompt=none", async () => {
    const routerClient = makeRouterClient({ search: "acr=mfa&prompt=none" });
    await expect(stepUp(routerClient as never)).rejects.toThrow(/prompt=none/);
  });

  it("redirects unsigned users to login with acr_values and return URL", async () => {
    const routerClient = makeRouterClient({
      search: "acr=mfa&max_age=300&post_login_redirect_url=%2Fpayouts",
      accessToken: null,
    });

    await stepUp(routerClient as never);

    expect(routerClient.kindeClient.login).not.toHaveBeenCalled();
    expect(routerClient.redirect).toHaveBeenCalledWith(
      "https://app.example.com/api/auth/login?acr_values=mfa&max_age=300&post_login_redirect_url=%2Fpayouts",
    );
    expect(routerClient._session.get("step_up_acr")).toBe("mfa");
    expect(routerClient._session.get("step_up_max_age")).toBe("300");
  });

  it("builds a step-up authorize URL for signed-in users", async () => {
    const routerClient = makeRouterClient({
      search: "acr=mfa&max_age=300&post_login_redirect_url=%2Fpayouts",
    });

    await stepUp(routerClient as never);

    expect(mockIsStepUpSupported).toHaveBeenCalledWith(
      "https://example.kinde.com",
    );
    expect(routerClient.kindeClient.login).toHaveBeenCalledWith(
      routerClient.sessionManager,
      {
        authUrlParams: {
          supports_reauth: "true",
          acr_values: "mfa",
          max_age: "300",
        },
      },
    );
    expect(routerClient._session.get("post_login_redirect_url")).toBe(
      "/payouts",
    );
    expect(cookieStoreMock.set).toHaveBeenCalledWith(
      "step_up_attempt",
      expect.stringContaining("/payouts"),
      expect.objectContaining({ httpOnly: true, maxAge: 600 }),
    );
    expect(routerClient.redirect).toHaveBeenCalledWith(
      "https://example.kinde.com/oauth2/auth?step=1",
    );
  });

  it("redirects with error (and marks attempt) when unsupported — no 500", async () => {
    mockIsStepUpSupported.mockResolvedValue(false);
    const routerClient = makeRouterClient({
      search: "acr=mfa&post_login_redirect_url=%2Fpayouts",
    });

    await stepUp(routerClient as never);

    expect(routerClient.kindeClient.login).not.toHaveBeenCalled();
    expect(cookieStoreMock.set).toHaveBeenCalledWith(
      "step_up_attempt",
      expect.stringContaining("/payouts"),
      expect.objectContaining({ maxAge: 600 }),
    );
    const redirected = (routerClient.redirect as ReturnType<typeof vi.fn>).mock
      .calls[0][0] as string;
    const url = new URL(redirected);
    expect(url.pathname).toBe("/payouts");
    expect(url.searchParams.get("error")).toBe("step_up_not_supported");
  });

  it("does not stamp attempt when kindeClient.login throws", async () => {
    const routerClient = makeRouterClient({ search: "acr=mfa" });
    routerClient.kindeClient.login.mockRejectedValueOnce(new Error("boom"));

    await expect(stepUp(routerClient as never)).rejects.toThrow("boom");
    expect(cookieStoreMock.set).not.toHaveBeenCalled();
  });

  it("accepts maxAge as an alias for max_age", async () => {
    const routerClient = makeRouterClient({ search: "acr=phr&maxAge=0" });

    await stepUp(routerClient as never);

    expect(routerClient.kindeClient.login).toHaveBeenCalledWith(
      routerClient.sessionManager,
      {
        authUrlParams: {
          supports_reauth: "true",
          acr_values: "phr",
          max_age: "0",
        },
      },
    );
  });

  it("preserves legitimate returnTo query params (e.g. state=pending)", async () => {
    const routerClient = makeRouterClient({
      search:
        "acr=mfa&post_login_redirect_url=%2Forders%3Fstate%3Dpending%26tab%3D1",
    });

    await stepUp(routerClient as never);

    expect(routerClient._session.get("post_login_redirect_url")).toBe(
      "/orders?state=pending&tab=1",
    );
    // Attempt stamp is canonicalized (state stripped) for loop-guard match.
    expect(cookieStoreMock.set).toHaveBeenCalledWith(
      "step_up_attempt",
      expect.stringContaining('"/orders?tab=1"'),
      expect.any(Object),
    );
  });

  it("forwards org_code on authorize", async () => {
    const routerClient = makeRouterClient({
      search: "acr=mfa&org_code=org_abc",
    });

    await stepUp(routerClient as never);

    expect(routerClient.kindeClient.login).toHaveBeenCalledWith(
      routerClient.sessionManager,
      {
        authUrlParams: {
          supports_reauth: "true",
          acr_values: "mfa",
          org_code: "org_abc",
        },
      },
    );
  });

  it("stamps attempt as / when returnTo omitted even if config postLogin is set", async () => {
    configMock.postLoginRedirectURL = "/dashboard";
    const routerClient = makeRouterClient({ search: "acr=mfa" });

    await stepUp(routerClient as never);

    expect(routerClient._session.get("post_login_redirect_url")).toBe(
      "/dashboard",
    );
    expect(cookieStoreMock.set).toHaveBeenCalledWith(
      "step_up_attempt",
      expect.stringContaining('"route":"/"'),
      expect.any(Object),
    );
  });

  it("stores and forwards an explicit / return path instead of config", async () => {
    configMock.postLoginRedirectURL = "/dashboard";
    const routerClient = makeRouterClient({
      search: "acr=mfa&post_login_redirect_url=%2F",
    });

    await stepUp(routerClient as never);

    expect(routerClient._session.get("post_login_redirect_url")).toBe("/");
    expect(cookieStoreMock.set).toHaveBeenCalledWith(
      "step_up_attempt",
      expect.stringContaining('"route":"/"'),
      expect.any(Object),
    );
  });
});
