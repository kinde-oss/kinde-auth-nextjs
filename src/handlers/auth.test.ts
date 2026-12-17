import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  clientOptions: {
    authDomain: "https://issuer.example.com",
    clientId: "cid",
    clientSecret: "secret",
    redirectURL: "https://app.example.com/api/auth/kinde_callback",
  },
}));

const h = vi.hoisted(() => {
  const make = (name: string) => vi.fn(async () => ({ handled: name }));
  return {
    callback: make("callback"),
    createOrg: make("createOrg"),
    login: make("login"),
    logout: make("logout"),
    setup: make("setup"),
    health: make("health"),
    portal: make("portal"),
    register: make("register"),
    endSession: make("endSession"),
    appCtor: vi.fn(),
    pagesCtor: vi.fn(),
    createStore: vi.fn(async () => {}),
  };
});

vi.mock("../config/index", () => ({
  config: mockConfig,
  routes: {
    login: "login",
    logout: "logout",
    register: "register",
    createOrg: "create_org",
    health: "health",
    setup: "setup",
    portal: "portal",
    endSession: "end_session",
  },
}));
vi.mock("./callback", () => ({ callback: h.callback }));
vi.mock("./createOrg", () => ({ createOrg: h.createOrg }));
vi.mock("./login", () => ({ login: h.login }));
vi.mock("./logout", () => ({ logout: h.logout }));
vi.mock("./setup", () => ({ setup: h.setup }));
vi.mock("./health", () => ({ health: h.health }));
vi.mock("./portal", () => ({ portal: h.portal }));
vi.mock("./register", () => ({ register: h.register }));
vi.mock("./endSession", () => ({ endSession: h.endSession }));
vi.mock("../routerClients/AppRouterClient", () => ({
  default: class {
    kind = "app";
    args: unknown[];
    constructor(...args: unknown[]) {
      this.args = args;
      h.appCtor(...args);
    }
    createStore = h.createStore;
  },
}));
vi.mock("../routerClients/PagesRouterClient", () => ({
  default: class {
    kind = "pages";
    args: unknown[];
    constructor(...args: unknown[]) {
      this.args = args;
      h.pagesCtor(...args);
    }
  },
}));

import { handleAuth } from "./auth";

const appReq = () => new Request("https://app.example.com/api/auth/login");

describe("handleAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(mockConfig.clientOptions, {
      authDomain: "https://issuer.example.com",
      clientId: "cid",
      clientSecret: "secret",
      redirectURL: "https://app.example.com/api/auth/kinde_callback",
    });
  });

  describe("configuration validation", () => {
    it("throws when the issuer url is missing", () => {
      mockConfig.clientOptions.authDomain = "";
      expect(() => handleAuth()).toThrow("'KINDE_ISSUER_URL' is required");
    });

    it("throws when the client id is missing and not in options", () => {
      mockConfig.clientOptions.clientId = "";
      expect(() => handleAuth()).toThrow("'KINDE_CLIENT_ID' is not set");
      expect(() =>
        handleAuth(undefined, undefined, { config: { clientId: "x" } }),
      ).not.toThrow();
    });

    it("throws when the client secret is missing and not in options", () => {
      mockConfig.clientOptions.clientSecret = "";
      expect(() => handleAuth()).toThrow("'KINDE_CLIENT_SECRET' is not set");
      expect(() =>
        handleAuth(undefined, undefined, { config: { clientSecret: "x" } }),
      ).not.toThrow();
    });

    it("throws when the site url is missing and not in options", () => {
      mockConfig.clientOptions.redirectURL = "";
      expect(() => handleAuth()).toThrow("'KINDE_SITE_URL' is not set");
      expect(() =>
        handleAuth(undefined, undefined, { config: { siteUrl: "x" } }),
      ).not.toThrow();
    });
  });

  describe("app router", () => {
    it.each([
      ["login", h.login],
      ["logout", h.logout],
      ["register", h.register],
      ["create_org", h.createOrg],
      ["health", h.health],
      ["setup", h.setup],
      ["portal", h.portal],
      ["end_session", h.endSession],
      ["kinde_callback", h.callback],
    ])("routes %s to its handler", async (endpoint, fn) => {
      const req = appReq();
      const ctx = { params: Promise.resolve({ kindeAuth: endpoint }) };
      const options = { onError: vi.fn() };
      const result = await handleAuth(
        undefined,
        undefined,
        options as any,
      )(req, ctx);
      expect(h.appCtor).toHaveBeenCalledWith(req, ctx, options);
      expect(h.createStore).toHaveBeenCalled();
      expect(fn).toHaveBeenCalledTimes(1);
      expect((fn.mock.calls[0] as any)[0].kind).toBe("app");
      expect(result).toEqual(await (fn.mock.results[0] as any).value);
    });

    it("uses the first element when kindeAuth is an array", async () => {
      await handleAuth()(appReq(), { params: { kindeAuth: ["login", "x"] } });
      expect(h.login).toHaveBeenCalled();
    });

    it("returns 404 for unknown endpoints", async () => {
      const res = await handleAuth()(appReq(), {
        params: { kindeAuth: "nope" },
      });
      expect(res).toBeInstanceOf(Response);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("This page could not be found.");
      expect(h.appCtor).not.toHaveBeenCalled();
    });

    it("supports the legacy (request, endpoint) call signature", async () => {
      const req = appReq();
      const options = { config: {} };
      const result = await handleAuth(req, "setup", options as any);
      expect(h.setup).toHaveBeenCalled();
      expect(h.appCtor).toHaveBeenCalledWith(
        req,
        { params: { kindeAuth: "setup" } },
        options,
      );
      expect(result).toEqual({ handled: "setup" });
    });
  });

  describe("pages router", () => {
    const res = () => {
      const r: any = { end: vi.fn() };
      r.status = vi.fn(() => r);
      return r;
    };

    it("routes to the handler with a PagesRouterClient", async () => {
      const clientOptions = { domain: "d" };
      const req = { query: { kindeAuth: "logout" } };
      const response = res();
      const result = await handleAuth(clientOptions as any)(req, response);
      expect(h.pagesCtor).toHaveBeenCalledWith(req, response, clientOptions);
      expect((h.logout.mock.calls[0] as any)[0].kind).toBe("pages");
      expect(result).toEqual({ handled: "logout" });
    });

    it("uses the first element when kindeAuth is an array", async () => {
      await handleAuth()({ query: { kindeAuth: ["register"] } }, res());
      expect(h.register).toHaveBeenCalled();
    });

    it("throws when no endpoint is provided", async () => {
      await expect(handleAuth()({ query: {} }, res())).rejects.toThrow(
        "Please check your Kinde setup",
      );
    });

    it("responds 404 for unknown endpoints", async () => {
      const response = res();
      await handleAuth()({ query: { kindeAuth: "nope" } }, response);
      expect(response.status).toHaveBeenCalledWith(404);
      expect(response.end).toHaveBeenCalled();
      expect(h.pagesCtor).not.toHaveBeenCalled();
    });
  });
});
