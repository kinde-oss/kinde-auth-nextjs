import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  redirectURL: "https://app.example.com",
  postLogoutRedirectURL: undefined as string | undefined,
}));

vi.mock("../config/index", () => ({ config: mockConfig }));

import { logout } from "./logout";

const createRouterClient = ({
  params = {},
  headers = {},
}: {
  params?: Record<string, string>;
  headers?: Record<string, string>;
} = {}) => {
  const searchParams = new URLSearchParams(params);
  return {
    req: { headers },
    searchParams,
    getSearchParam: vi.fn((k: string) => searchParams.get(k)),
    redirect: vi.fn((url: string) => ({ redirect: url })),
    noContent: vi.fn(() => ({ noContent: true })),
    kindeClient: {
      logout: vi.fn(async () => new URL("https://issuer.example.com/logout")),
    },
    sessionManager: { id: "sm" },
  } as any;
};

const redirectedTo = (client: any) => new URL(client.redirect.mock.calls[0][0]);

describe("logout handler", () => {
  beforeEach(() => {
    mockConfig.postLogoutRedirectURL = undefined;
  });

  it("returns 204 no-content for prefetch requests", async () => {
    const client = createRouterClient({ headers: { "x-moz": "prefetch" } });
    expect(await logout(client)).toEqual({ noContent: true });
    expect(client.noContent).toHaveBeenCalledTimes(1);
    expect(client.kindeClient.logout).not.toHaveBeenCalled();
  });

  it("redirects to the logout url without redirect param when none configured", async () => {
    const client = createRouterClient();
    await logout(client);
    expect(client.kindeClient.logout).toHaveBeenCalledWith(
      client.sessionManager,
    );
    expect(client.redirect).toHaveBeenCalledWith(
      "https://issuer.example.com/logout",
    );
  });

  it("uses an absolute post_logout_redirect_url query param", async () => {
    mockConfig.postLogoutRedirectURL = "https://config.example.com";
    const client = createRouterClient({
      params: { post_logout_redirect_url: "https://other.example.com/bye" },
    });
    await logout(client);
    expect(redirectedTo(client).searchParams.get("redirect")).toBe(
      "https://other.example.com/bye",
    );
  });

  it("prefixes a relative redirect with the site url", async () => {
    const client = createRouterClient({
      params: { post_logout_redirect_url: "/goodbye" },
    });
    await logout(client);
    expect(redirectedTo(client).searchParams.get("redirect")).toBe(
      "https://app.example.com/goodbye",
    );
  });

  it("falls back to config.postLogoutRedirectURL", async () => {
    mockConfig.postLogoutRedirectURL = "https://config.example.com";
    const client = createRouterClient();
    await logout(client);
    expect(redirectedTo(client).searchParams.get("redirect")).toBe(
      "https://config.example.com",
    );
  });
});
