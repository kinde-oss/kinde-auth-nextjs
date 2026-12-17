import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import packageJson from "../../package.json";

const ENV_KEYS = [
  "KINDE_SITE_URL",
  "NEXT_PUBLIC_KINDE_SITE_URL",
  "KINDE_POST_LOGIN_ALLOWED_URL_REGEX",
  "NEXT_PUBLIC_KINDE_AUTH_API_PATH",
  "KINDE_AUTH_API_PATH",
  "KINDE_POST_LOGIN_REDIRECT_URL",
  "KINDE_POST_LOGIN_URL_REDIRECT_URL",
  "KINDE_POST_LOGOUT_REDIRECT_URL",
  "KINDE_ISSUER_URL",
  "NEXT_PUBLIC_KINDE_ISSUER_URL",
  "KINDE_CLIENT_ID",
  "NEXT_PUBLIC_KINDE_CLIENT_ID",
  "KINDE_CLIENT_SECRET",
  "KINDE_AUDIENCE",
  "KINDE_COOKIE_DOMAIN",
  "KINDE_SCOPE",
  "KINDE_DEBUG_MODE",
  "KINDE_AUTH_LOGIN_ROUTE",
  "KINDE_AUTH_LOGOUT_ROUTE",
  "KINDE_AUTH_REGISTER_ROUTE",
  "KINDE_AUTH_CREATEORG_ROUTE",
  "KINDE_AUTH_HEALTH_ROUTE",
  "KINDE_AUTH_SETUP_ROUTE",
  "KINDE_AUTH_PORTAL_ROUTE",
  "KINDE_AUTH_ENDSESSION_ROUTE",
];

const load = async (env: Record<string, string> = {}) => {
  for (const key of ENV_KEYS) vi.stubEnv(key, undefined);
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.resetModules();
  return import("./index");
};

describe("config", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllEnvs());

  it("uses defaults when no env is set", async () => {
    const { config, routes } = await load();
    expect(config.isDebugMode).toBe(false);
    expect(config.apiPath).toBe("/api/auth");
    expect(config.redirectURL).toBeUndefined();
    expect(config.postLoginRedirectURL).toBeUndefined();
    expect(config.issuerURL).toBeUndefined();
    expect(config.clientID).toBeUndefined();
    expect(config.audience).toBe("");
    expect(config.SESSION_PREFIX).toBe("pkce-verifier");
    expect(config.redirectRoutes.callback).toBe("/api/auth/kinde_callback");
    expect(config.clientOptions).toEqual({
      audience: "",
      authDomain: "",
      clientId: "",
      clientSecret: "",
      logoutRedirectURL: "",
      redirectURL: "undefined/api/auth/kinde_callback",
      frameworkVersion: packageJson.version,
      scope: "openid profile email offline",
    });
    expect(routes).toEqual({
      login: "login",
      logout: "logout",
      register: "register",
      createOrg: "create_org",
      health: "health",
      setup: "setup",
      portal: "portal",
      endSession: "end_session",
    });
  });

  it("reads and normalises primary env vars", async () => {
    const { config } = await load({
      KINDE_SITE_URL: " https://app.example.com/ ",
      KINDE_AUTH_API_PATH: "/custom/auth/",
      KINDE_POST_LOGIN_REDIRECT_URL: "https://app.example.com/dash/",
      KINDE_POST_LOGOUT_REDIRECT_URL: "https://app.example.com/bye/",
      KINDE_POST_LOGIN_ALLOWED_URL_REGEX: "^https://app",
      KINDE_ISSUER_URL: "https://issuer.example.com/",
      KINDE_CLIENT_ID: "cid",
      KINDE_CLIENT_SECRET: "secret",
      KINDE_AUDIENCE: "aud1 aud2",
      KINDE_COOKIE_DOMAIN: ".example.com/",
      KINDE_SCOPE: "openid",
      KINDE_DEBUG_MODE: "true",
    });
    expect(config).toMatchObject({
      isDebugMode: true,
      apiPath: "/custom/auth",
      redirectURL: "https://app.example.com",
      postLoginRedirectURL: "https://app.example.com/dash",
      postLogoutRedirectURL: "https://app.example.com/bye",
      postLoginAllowedURLRegex: "^https://app",
      issuerURL: "https://issuer.example.com",
      clientID: "cid",
      clientSecret: "secret",
      audience: ["aud1", "aud2"],
      cookieDomain: ".example.com",
      redirectRoutes: { callback: "/custom/auth/kinde_callback" },
    });
    expect(config.clientOptions).toMatchObject({
      audience: ["aud1", "aud2"],
      authDomain: "https://issuer.example.com",
      clientId: "cid",
      clientSecret: "secret",
      logoutRedirectURL: "https://app.example.com/bye",
      redirectURL: "https://app.example.com/custom/auth/kinde_callback",
      scope: "openid",
    });
  });

  it("falls back to NEXT_PUBLIC_ and legacy variable names", async () => {
    const { config } = await load({
      NEXT_PUBLIC_KINDE_SITE_URL: "https://pub.example.com",
      NEXT_PUBLIC_KINDE_ISSUER_URL: "https://pub-issuer.example.com",
      NEXT_PUBLIC_KINDE_CLIENT_ID: "pub-cid",
      KINDE_POST_LOGIN_URL_REDIRECT_URL: "https://pub.example.com/legacy",
      KINDE_DEBUG_MODE: "false",
    });
    expect(config.redirectURL).toBe("https://pub.example.com");
    expect(config.issuerURL).toBe("https://pub-issuer.example.com");
    expect(config.clientID).toBe("pub-cid");
    expect(config.postLoginRedirectURL).toBe("https://pub.example.com/legacy");
    expect(config.isDebugMode).toBe(false);
  });

  it("prefers NEXT_PUBLIC_KINDE_AUTH_API_PATH over KINDE_AUTH_API_PATH", async () => {
    const { config } = await load({
      NEXT_PUBLIC_KINDE_AUTH_API_PATH: "/public/auth",
      KINDE_AUTH_API_PATH: "/private/auth",
    });
    expect(config.apiPath).toBe("/public/auth");
  });

  it("accepts valid custom route names", async () => {
    const { routes } = await load({
      KINDE_AUTH_LOGIN_ROUTE: "sign-in",
      KINDE_AUTH_LOGOUT_ROUTE: "sign_out",
      KINDE_AUTH_REGISTER_ROUTE: "signUp",
      KINDE_AUTH_CREATEORG_ROUTE: "new-org",
      KINDE_AUTH_HEALTH_ROUTE: "ping",
      KINDE_AUTH_SETUP_ROUTE: "init1",
      KINDE_AUTH_PORTAL_ROUTE: "account",
      KINDE_AUTH_ENDSESSION_ROUTE: "bye",
    });
    expect(routes).toEqual({
      login: "sign-in",
      logout: "sign_out",
      register: "signUp",
      createOrg: "new-org",
      health: "ping",
      setup: "init1",
      portal: "account",
      endSession: "bye",
    });
  });

  it("rejects unsafe custom route names and falls back to defaults", async () => {
    const { routes } = await load({
      KINDE_AUTH_LOGIN_ROUTE: "../evil",
      KINDE_AUTH_LOGOUT_ROUTE: "a/b",
      KINDE_AUTH_REGISTER_ROUTE: "x?y=1",
      KINDE_AUTH_CREATEORG_ROUTE: "has space",
      KINDE_AUTH_HEALTH_ROUTE: "",
    });
    expect(routes.login).toBe("login");
    expect(routes.logout).toBe("logout");
    expect(routes.register).toBe("register");
    expect(routes.createOrg).toBe("create_org");
    expect(routes.health).toBe("health");
  });

  it("exposes an unauthenticated initialState with inert getters", async () => {
    const { config } = await load();
    const state = config.initialState;
    expect(state).toMatchObject({
      accessToken: null,
      idToken: null,
      isAuthenticated: false,
      isLoading: true,
      organization: null,
      permissions: [],
      user: null,
      userOrganizations: [],
    });
    const getters = Object.entries(state).filter(
      ([, v]) => typeof v === "function",
    ) as [string, () => unknown][];
    expect(getters).toHaveLength(14);
    for (const [name, fn] of getters) {
      expect(fn(), name).toEqual(name === "getPermissions" ? [] : null);
    }
  });
});
