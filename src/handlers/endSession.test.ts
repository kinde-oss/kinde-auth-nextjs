import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  clientOptions: {
    authDomain: "https://issuer.example.com",
    clientId: "cid",
    clientSecret: "secret",
  },
}));

vi.mock("../config/index", () => ({ config: mockConfig }));

import { endSession } from "./endSession";

const createRouterClient = (session: Record<string, string | null> = {}) =>
  ({
    json: vi.fn((data: unknown, init: unknown) => ({ data, init })),
    sessionManager: {
      getSessionItem: vi.fn(async (k: string) => session[k] ?? null),
      destroySession: vi.fn(async () => {}),
    },
  }) as any;

describe("endSession handler", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, statusText: "OK" });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("revokes both tokens, destroys the session and returns success", async () => {
    const client = createRouterClient({
      access_token: "at",
      refresh_token: "rt",
    });
    const result = await endSession(client);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://issuer.example.com/oauth2/revoke");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "Content-Type": "application/x-www-form-urlencoded",
    });
    expect(Object.fromEntries(init.body)).toEqual({
      token: "at",
      client_id: "cid",
      client_secret: "secret",
      token_type_hint: "access_token",
    });
    expect(
      Object.fromEntries(fetchMock.mock.calls[1][1].body).token_type_hint,
    ).toBe("refresh_token");
    expect(client.sessionManager.destroySession).toHaveBeenCalled();
    expect(result).toEqual({ data: { success: true }, init: { status: 200 } });
  });

  it("skips revocation for missing tokens", async () => {
    const client = createRouterClient({ refresh_token: "rt" });
    await endSession(client);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(fetchMock.mock.calls[0][1].body).token).toBe(
      "rt",
    );
    expect(client.sessionManager.destroySession).toHaveBeenCalled();
  });

  it("still succeeds when revocation responds non-ok", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      statusText: "Bad Request",
    });
    const client = createRouterClient({ access_token: "at" });
    const result = await endSession(client);
    expect(client.sessionManager.destroySession).toHaveBeenCalled();
    expect(result.data).toEqual({ success: true });
  });

  it.each([
    [new Error("destroy failed"), "destroy failed"],
    ["plain", "plain"],
  ])("returns 500 when session destruction throws %s", async (err, msg) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = createRouterClient();
    client.sessionManager.destroySession.mockRejectedValue(err);
    const result = await endSession(client);
    expect(result).toEqual({
      data: { success: false, error: msg },
      init: { status: 500 },
    });
    expect(log).toHaveBeenCalledWith("Session termination error:", err);
    log.mockRestore();
  });
});
