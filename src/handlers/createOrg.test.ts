import { describe, it, expect, vi } from "vitest";
import { createOrg } from "./createOrg";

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
      createOrg: vi.fn(
        async () => new URL("https://issuer.example.com/oauth2/auth?create=1"),
      ),
    },
    sessionManager: { setSessionItem: vi.fn() },
  } as any;
};

describe("createOrg handler", () => {
  it("returns 204 no-content for prefetch requests", async () => {
    const client = createRouterClient({ headers: { "x-purpose": "prefetch" } });
    expect(await createOrg(client)).toEqual({ noContent: true });
    expect(client.noContent).toHaveBeenCalledTimes(1);
    expect(client.kindeClient.createOrg).not.toHaveBeenCalled();
  });

  it("redirects with org_name and is_create_org", async () => {
    const client = createRouterClient({ params: { org_name: "Acme" } });
    const result = await createOrg(client);
    expect(client.kindeClient.createOrg).toHaveBeenCalledWith(
      client.sessionManager,
      { org_name: "Acme", is_create_org: true },
    );
    expect(result).toEqual({
      redirect: "https://issuer.example.com/oauth2/auth?create=1",
    });
  });

  it("forwards invitation_code when creating an organization", async () => {
    const client = createRouterClient({
      params: { invitation_code: "inv_123" },
    });
    await createOrg(client);
    expect(client.kindeClient.createOrg).toHaveBeenCalledWith(
      client.sessionManager,
      {
        org_name: undefined,
        is_create_org: true,
        authUrlParams: {
          invitation_code: "inv_123",
          is_invitation: "true",
        },
      },
    );
  });

  it("passes undefined org_name when absent", async () => {
    const client = createRouterClient();
    await createOrg(client);
    expect(client.kindeClient.createOrg).toHaveBeenCalledWith(
      client.sessionManager,
      { org_name: undefined, is_create_org: true },
    );
    expect(client.sessionManager.setSessionItem).not.toHaveBeenCalled();
  });

  it("stores a valid state", async () => {
    const client = createRouterClient({ params: { state: "s-1" } });
    await createOrg(client);
    expect(client.sessionManager.setSessionItem).toHaveBeenCalledWith(
      "state",
      "s-1",
    );
  });

  it("throws on invalid state", async () => {
    const client = createRouterClient({ params: { state: "<bad>" } });
    await expect(createOrg(client)).rejects.toThrow("Invalid state supplied");
    expect(client.kindeClient.createOrg).not.toHaveBeenCalled();
  });
});
