import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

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
  createKindeServerClient: vi.fn((_grant: string, cfg: unknown) => ({
    client: true,
    cfg,
  })),
  cookies: vi.fn(async () => ({ store: true })),
  appRouterSessionManager: vi.fn((store: unknown) => ({ sm: store })),
}));

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("@kinde-oss/kinde-typescript-sdk", () => ({
  createKindeServerClient: m.createKindeServerClient,
}));
vi.mock("next/headers", () => ({ cookies: m.cookies }));
vi.mock("../session/sessionManager", () => ({
  appRouterSessionManager: m.appRouterSessionManager,
}));

import AppRouterClient from "./AppRouterClient";

const req = () =>
  new NextRequest("https://app.example.com/api/auth/login?foo=bar&a=1");

describe("AppRouterClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.redirectURL = "https://app.example.com";
  });

  it("builds clientConfig from env config when no options are given", () => {
    const r = req();
    const client = new AppRouterClient(r, {}, { config: {} });
    expect(client.clientConfig).toEqual({
      ...mockConfig.clientOptions,
      framework: "Next.js:App",
      siteUrl: "https://app.example.com",
    });
    expect(m.createKindeServerClient).toHaveBeenCalledWith(
      "AUTHORIZATION_CODE",
      client.clientConfig,
    );
    expect(client.kindeClient).toEqual({
      client: true,
      cfg: client.clientConfig,
    });
    expect(client.req).toBe(r);
    expect(client.getUrl().toString()).toBe(
      "https://app.example.com/api/auth/login?foo=bar&a=1",
    );
    expect(client.searchParams.get("foo")).toBe("bar");
    expect(client.getSearchParam("a")).toBe("1");
    expect(client.getSearchParam("missing")).toBeNull();
  });

  it("prefers values passed in options", () => {
    mockConfig.redirectURL = undefined;
    const client = new AppRouterClient(
      req(),
      {},
      {
        config: {
          audience: ["opt-aud"],
          issuerURL: "https://opt-issuer.example.com",
          clientId: "opt-cid",
          clientSecret: "opt-secret",
          postLogoutRedirectUrl: "https://opt.example.com/bye",
          siteUrl: "https://opt.example.com",
          scope: "openid email",
        },
      },
    );
    expect(client.clientConfig).toMatchObject({
      audience: ["opt-aud"],
      authDomain: "https://opt-issuer.example.com",
      clientId: "opt-cid",
      clientSecret: "opt-secret",
      logoutRedirectURL: "https://opt.example.com/bye",
      redirectURL: "https://opt.example.com/api/auth/kinde_callback",
      siteUrl: "https://opt.example.com",
      scope: "openid email",
    });
  });

  it("createStore builds an app router session manager from cookies()", async () => {
    const client = new AppRouterClient(req(), {}, { config: {} });
    await client.createStore();
    expect(m.cookies).toHaveBeenCalled();
    expect(m.appRouterSessionManager).toHaveBeenCalledWith({ store: true });
    expect(client.sessionManager).toEqual({ sm: { store: true } });
  });

  it("redirect returns a NextResponse redirect", () => {
    const client = new AppRouterClient(req(), {}, { config: {} });
    const res = client.redirect("https://dest.example.com/x");
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("https://dest.example.com/x");
  });

  it("json returns a NextResponse with default and custom status", async () => {
    const client = new AppRouterClient(req(), {}, { config: {} });
    const ok = client.json({ a: 1 });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ a: 1 });
    expect(client.json({ e: 1 }, { status: 500 }).status).toBe(500);
  });

  it("error returns a network error Response", () => {
    const client = new AppRouterClient(req(), {}, { config: {} });
    const result = client.error();
    expect(result).toBeInstanceOf(Response);
    expect(result.type).toBe("error");
  });

  it("onError invokes the callback when provided", () => {
    const onError = vi.fn();
    const client = new AppRouterClient(req(), {}, { onError, config: {} });
    const err = new Error("x");
    client.onError(err);
    expect(onError).toHaveBeenCalledWith(err);
  });

  it("onError is a no-op without a callback", () => {
    const client = new AppRouterClient(req(), {}, { config: {} });
    expect(() => client.onError(new Error("x"))).not.toThrow();
  });

  it("works when options are omitted and the site url is configured", () => {
    const client = new AppRouterClient(req(), {}, undefined);
    expect(client.clientConfig.siteUrl).toBe("https://app.example.com");
  });

  // Documents current behaviour: siteUrl falls back to options.config.siteUrl
  // without optional chaining, so omitting options with no KINDE_SITE_URL throws.
  it("throws a TypeError when options are omitted and no site url is configured", () => {
    mockConfig.redirectURL = undefined;
    expect(() => new AppRouterClient(req(), {}, undefined)).toThrow(TypeError);
  });
});
