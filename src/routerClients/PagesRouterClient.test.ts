import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  apiPath: "/api/auth",
  redirectURL: "https://app.example.com" as string | undefined,
  grantType: "AUTHORIZATION_CODE",
  clientOptions: {
    audience: ["env-aud"],
    authDomain: "https://issuer.example.com",
    clientId: "env-cid",
    clientSecret: "env-secret",
    logoutRedirectURL: "https://app.example.com/bye",
    redirectURL: "https://app.example.com/api/auth/kinde_callback",
    frameworkVersion: "1.0.0",
    scope: "openid",
  },
}));

const m = vi.hoisted(() => ({
  createKindeServerClient: vi.fn(() => ({ client: true })),
  pageRouterSessionManager: vi.fn((req: unknown, res: unknown) => ({
    req,
    res,
  })),
}));

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("@kinde-oss/kinde-typescript-sdk", () => ({
  createKindeServerClient: m.createKindeServerClient,
}));
vi.mock("../session/sessionManager", () => ({
  pageRouterSessionManager: m.pageRouterSessionManager,
  sessionManager: vi.fn(),
}));

import PagesRouterClient from "./PagesRouterClient";

const createRes = () => {
  const res: any = {
    redirect: vi.fn((url: string) => ({ redirected: url })),
    json: vi.fn((data: unknown) => ({ body: data })),
  };
  res.status = vi.fn(() => res);
  return res;
};

const req = () => ({ url: "/api/auth/login?foo=bar", headers: {} });

describe("PagesRouterClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.redirectURL = "https://app.example.com";
  });

  it("builds clientConfig, url and session manager from env config", () => {
    const r = req();
    const res = createRes();
    const client = new PagesRouterClient(r, res, { config: {} });
    expect(client.clientConfig).toEqual({
      ...mockConfig.clientOptions,
      framework: "Next.js:Pages",
      siteUrl: "https://app.example.com",
    });
    expect(m.createKindeServerClient).toHaveBeenCalledWith(
      "AUTHORIZATION_CODE",
      client.clientConfig,
    );
    expect(client.kindeClient).toEqual({ client: true });
    expect(client.req).toBe(r);
    expect(client.res).toBe(res);
    expect(client.getUrl().toString()).toBe(
      "https://app.example.com/api/auth/login?foo=bar",
    );
    expect(client.searchParams.get("foo")).toBe("bar");
    expect(client.getSearchParam("foo")).toBe("bar");
    expect(client.getSearchParam("nope")).toBeNull();
    expect(m.pageRouterSessionManager).toHaveBeenCalledWith(r, res);
    expect(client.sessionManager).toEqual({ req: r, res });
  });

  it("prefers values passed in options", () => {
    mockConfig.redirectURL = undefined;
    const client = new PagesRouterClient(req(), createRes(), {
      config: {
        audience: ["opt-aud"],
        issuerURL: "https://opt-issuer.example.com",
        clientId: "opt-cid",
        clientSecret: "opt-secret",
        postLogoutRedirectUrl: "https://opt.example.com/bye",
        siteUrl: "https://opt.example.com",
      },
    });
    expect(client.clientConfig).toMatchObject({
      audience: ["opt-aud"],
      authDomain: "https://opt-issuer.example.com",
      clientId: "opt-cid",
      clientSecret: "opt-secret",
      logoutRedirectURL: "https://opt.example.com/bye",
      redirectURL: "https://opt.example.com/api/auth/kinde_callback",
      siteUrl: "https://opt.example.com",
    });
    expect(client.getUrl().origin).toBe("https://opt.example.com");
  });

  it("redirect delegates to res.redirect", () => {
    const res = createRes();
    const client = new PagesRouterClient(req(), res, undefined);
    expect(client.redirect("https://dest.example.com")).toEqual({
      redirected: "https://dest.example.com",
    });
    expect(res.redirect).toHaveBeenCalledWith("https://dest.example.com");
  });

  it("json sets status (default 200) and sends body", () => {
    const res = createRes();
    const client = new PagesRouterClient(req(), res, undefined);
    client.json({ a: 1 });
    expect(res.status).toHaveBeenLastCalledWith(200);
    expect(res.json).toHaveBeenLastCalledWith({ a: 1 });
    client.json({ e: 1 }, { status: 500 });
    expect(res.status).toHaveBeenLastCalledWith(500);
    expect(res.json).toHaveBeenLastCalledWith({ e: 1 });
  });

  // Documents current behaviour: siteUrl falls back to options.config.siteUrl
  // without optional chaining, so omitting options with no KINDE_SITE_URL throws.
  it("throws a TypeError when options are omitted and no site url is configured", () => {
    mockConfig.redirectURL = undefined;
    expect(() => new PagesRouterClient(req(), createRes(), undefined)).toThrow(
      TypeError,
    );
  });
});
