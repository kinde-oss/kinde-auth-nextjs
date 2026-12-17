import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  isDebugMode: false,
  redirectURL: "https://app.example.com",
  apiPath: "/api/auth",
  postLoginRedirectURL: undefined as string | undefined,
  postLoginAllowedURLRegex: undefined as string | undefined,
}));

vi.mock("../config/index", () => ({
  config: mockConfig,
  routes: { login: "login" },
}));

import { callback } from "./callback";

type Params = Record<string, string>;

const createRouterClient = ({
  params = {},
  session = {},
  handleRedirectToApp = vi.fn().mockResolvedValue(undefined),
}: {
  params?: Params;
  session?: Record<string, unknown>;
  handleRedirectToApp?: ReturnType<typeof vi.fn>;
} = {}) => {
  const store = { ...session };
  return {
    getSearchParam: vi.fn((key: string) => params[key] ?? null),
    getUrl: vi.fn(
      () => new URL("https://app.example.com/api/auth/kinde_callback"),
    ),
    redirect: vi.fn((url: string) => ({ redirect: url })),
    json: vi.fn((data: unknown, init: unknown) => ({ json: data, init })),
    clientConfig: { siteUrl: "https://app.example.com" },
    kindeClient: { handleRedirectToApp },
    sessionManager: {
      getSessionItem: vi.fn(async (key: string) => store[key] ?? null),
      removeSessionItem: vi.fn(async (key: string) => {
        delete store[key];
      }),
    },
  } as any;
};

const redirectedTo = (client: any) => new URL(client.redirect.mock.calls[0][0]);

describe("callback handler", () => {
  beforeEach(() => {
    mockConfig.postLoginRedirectURL = undefined;
    mockConfig.postLoginAllowedURLRegex = undefined;
    mockConfig.isDebugMode = false;
  });

  describe("when the auth server returns an error", () => {
    it("redirects to login and preserves state (e.g. prompt=none failure)", async () => {
      const client = createRouterClient({
        params: { error: "login_required", state: "abc123" },
      });

      await callback(client);

      const url = redirectedTo(client);
      expect(url.origin + url.pathname).toBe(
        "https://app.example.com/api/auth/login",
      );
      expect(url.searchParams.get("state")).toBe("abc123");
      expect(client.kindeClient.handleRedirectToApp).not.toHaveBeenCalled();
    });

    it("redirects to login without state when none is present", async () => {
      const client = createRouterClient({ params: { error: "access_denied" } });

      await callback(client);

      expect(client.redirect).toHaveBeenCalledWith(
        "https://app.example.com/api/auth/login",
      );
    });

    it("rebuilds the login URL from reauth_state on login_link_expired", async () => {
      const reauthState = btoa(
        JSON.stringify({ org_code: "org_1", login_hint: "a@b.com" }),
      );
      const client = createRouterClient({
        params: { error: "LOGIN_LINK_EXPIRED", reauth_state: reauthState },
      });

      await callback(client);

      const url = redirectedTo(client);
      expect(url.pathname).toBe("/api/auth/login");
      expect(url.searchParams.get("org_code")).toBe("org_1");
      expect(url.searchParams.get("login_hint")).toBe("a@b.com");
    });

    it("falls back to login when reauth_state is malformed", async () => {
      const client = createRouterClient({
        params: {
          error: "login_link_expired",
          reauth_state: "%%%not-base64",
          state: "s1",
        },
      });

      await callback(client);

      const url = redirectedTo(client);
      expect(url.pathname).toBe("/api/auth/login");
      expect(url.searchParams.get("state")).toBe("s1");
    });

    it("falls back to login when login_link_expired has no reauth_state", async () => {
      const client = createRouterClient({
        params: { error: "login_link_expired" },
      });

      await callback(client);

      expect(client.redirect).toHaveBeenCalledWith(
        "https://app.example.com/api/auth/login",
      );
    });
  });

  describe("when the code exchange fails", () => {
    it("returns a docs-linked 500 for state-not-found errors", async () => {
      const client = createRouterClient({
        handleRedirectToApp: vi
          .fn()
          .mockRejectedValue(new Error("Expected: State not found")),
      });

      await callback(client);

      const [body, init] = client.json.mock.calls[0];
      expect(init).toEqual({ status: 500 });
      expect(body.error).toContain("#state-not-found-error");
      expect(client.redirect).not.toHaveBeenCalled();
    });

    it("returns the error message as a 500 for other errors", async () => {
      const client = createRouterClient({
        handleRedirectToApp: vi.fn().mockRejectedValue(new Error("boom")),
      });

      await callback(client);

      expect(client.json).toHaveBeenCalledWith(
        { error: "boom" },
        { status: 500 },
      );
    });
  });

  describe("after a successful code exchange", () => {
    it("redirects to the site URL when no post-login URL is configured", async () => {
      const client = createRouterClient();

      await callback(client);

      expect(client.redirect).toHaveBeenCalledWith("https://app.example.com/");
    });

    it("prefers the post_login_redirect_url stored in the session and clears it", async () => {
      mockConfig.postLoginRedirectURL = "https://app.example.com/config";
      const client = createRouterClient({
        session: { post_login_redirect_url: "/dashboard" },
      });

      await callback(client);

      expect(client.redirect).toHaveBeenCalledWith(
        "https://app.example.com/dashboard",
      );
      expect(client.sessionManager.removeSessionItem).toHaveBeenCalledWith(
        "post_login_redirect_url",
      );
    });

    it("uses the configured post-login URL when the session has none", async () => {
      mockConfig.postLoginRedirectURL = "https://other.example.com/home";
      const client = createRouterClient();

      await callback(client);

      expect(client.redirect).toHaveBeenCalledWith(
        "https://other.example.com/home",
      );
    });

    it("appends the stored state to the redirect and removes it from the session", async () => {
      const client = createRouterClient({
        session: { state: "xyz", post_login_redirect_url: "/a" },
      });

      await callback(client);

      expect(redirectedTo(client).searchParams.get("state")).toBe("xyz");
      expect(client.sessionManager.removeSessionItem).toHaveBeenCalledWith(
        "state",
      );
    });

    it("ignores a post-login URL that fails the allow-list regex", async () => {
      mockConfig.postLoginAllowedURLRegex = "^https://app\\.example\\.com";
      const client = createRouterClient({
        session: { post_login_redirect_url: "https://evil.example.net/x" },
      });

      await callback(client);

      expect(client.redirect).toHaveBeenCalledWith("https://app.example.com/");
    });

    it("allows a post-login URL that matches the allow-list regex", async () => {
      mockConfig.postLoginAllowedURLRegex = "^https://app\\.example\\.com";
      const client = createRouterClient({
        session: {
          post_login_redirect_url: "https://app.example.com/settings",
        },
      });

      await callback(client);

      expect(client.redirect).toHaveBeenCalledWith(
        "https://app.example.com/settings",
      );
    });

    it("throws on an invalid allow-list regex", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockConfig.postLoginAllowedURLRegex = "([";
      const client = createRouterClient();

      await expect(callback(client)).rejects.toThrow(
        /Invalid postLoginAllowedURLRegex pattern/,
      );
    });
  });

  it("logs the exchange error in debug mode", async () => {
    mockConfig.isDebugMode = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("boom");
    const client = createRouterClient({
      handleRedirectToApp: vi.fn().mockRejectedValue(failure),
    });

    await callback(client);

    expect(error).toHaveBeenCalledWith("callback", failure);
  });
});
