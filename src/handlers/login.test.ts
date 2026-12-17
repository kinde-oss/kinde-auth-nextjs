import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  postLoginRedirectURL: undefined as string | undefined,
}));

vi.mock("../config/index", () => ({ config: mockConfig }));

import { login } from "./login";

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
      login: vi.fn(
        async () => new URL("https://issuer.example.com/oauth2/auth?x=1"),
      ),
    },
    sessionManager: { setSessionItem: vi.fn() },
  } as any;
};

describe("login handler", () => {
  beforeEach(() => {
    mockConfig.postLoginRedirectURL = undefined;
  });

  it("returns 204 no-content for prefetch requests", async () => {
    const client = createRouterClient({ headers: { purpose: "prefetch" } });
    expect(await login(client)).toEqual({ noContent: true });
    expect(client.noContent).toHaveBeenCalledTimes(1);
    expect(client.kindeClient.login).not.toHaveBeenCalled();
  });

  it("redirects to the auth url with search params and supports_reauth", async () => {
    const client = createRouterClient({ params: { org_code: "org_1" } });
    const result = await login(client);
    expect(client.kindeClient.login).toHaveBeenCalledWith(
      client.sessionManager,
      { authUrlParams: { org_code: "org_1", supports_reauth: "true" } },
    );
    expect(result).toEqual({
      redirect: "https://issuer.example.com/oauth2/auth?x=1",
    });
    expect(client.sessionManager.setSessionItem).not.toHaveBeenCalled();
  });

  it("stores a valid passed state", async () => {
    const client = createRouterClient({ params: { state: "abc_123" } });
    await login(client);
    expect(client.sessionManager.setSessionItem).toHaveBeenCalledWith(
      "state",
      "abc_123",
    );
  });

  it("throws on invalid state", async () => {
    const client = createRouterClient({ params: { state: "bad state!" } });
    await expect(login(client)).rejects.toThrow("Invalid state supplied");
    expect(client.kindeClient.login).not.toHaveBeenCalled();
  });

  it("stores post_login_redirect_url from the query", async () => {
    mockConfig.postLoginRedirectURL = "https://config.example.com";
    const client = createRouterClient({
      params: { post_login_redirect_url: "https://app.example.com/dash" },
    });
    await login(client);
    expect(client.sessionManager.setSessionItem).toHaveBeenCalledWith(
      "post_login_redirect_url",
      "https://app.example.com/dash",
    );
  });

  it("falls back to config.postLoginRedirectURL", async () => {
    mockConfig.postLoginRedirectURL = "https://config.example.com";
    const client = createRouterClient();
    await login(client);
    expect(client.sessionManager.setSessionItem).toHaveBeenCalledWith(
      "post_login_redirect_url",
      "https://config.example.com",
    );
  });
});
