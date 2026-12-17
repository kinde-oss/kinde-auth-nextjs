import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  apiPath: "/api/auth",
  isDebugMode: false,
}));
vi.mock("../config/index", () => ({
  config: mockConfig,
  routes: { setup: "setup" },
}));

const refreshTokensServerAction = vi.hoisted(() => vi.fn());
vi.mock("../session/refreshTokensServerAction", () => ({
  refreshTokensServerAction,
}));

import { fetchKindeState, getRefreshTokensServerAction } from "./utils";

const env = { clientId: "cid", issuerUrl: "https://iss", redirectUrl: "/cb" };

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("getRefreshTokensServerAction", () => {
  it("returns the server action when importable", async () => {
    expect(await getRefreshTokensServerAction()).toBe(
      refreshTokensServerAction,
    );
  });

  it("returns null when the import fails", async () => {
    vi.resetModules();
    vi.doMock("../session/refreshTokensServerAction", () => {
      throw new Error("not available");
    });
    const mod = await import("./utils");
    expect(await mod.getRefreshTokensServerAction()).toBeNull();
    vi.doUnmock("../session/refreshTokensServerAction");
  });
});

describe("fetchKindeState", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    mockConfig.isDebugMode = false;
  });

  it("requests the setup route and returns kinde state on OK", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({
        message: "OK",
        error: null,
        env,
        user: { id: "u" },
        accessTokenEncoded: "at",
      }),
    );
    const res = await fetchKindeState();
    expect(fetchSpy).toHaveBeenCalledWith("/api/auth/setup");
    expect(res).toEqual({
      success: true,
      kindeState: { user: { id: "u" }, accessTokenEncoded: "at" },
      env,
    });
  });

  it("returns not logged in for a 401 NOT_LOGGED_IN response", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({ message: "NOT_LOGGED_IN", error: null, env }, 401),
    );
    expect(await fetchKindeState()).toEqual({
      success: false,
      error: "Not logged in",
      env,
    });
  });

  it("returns a null env for a 401 NOT_LOGGED_IN response without env", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({ message: "NOT_LOGGED_IN", error: null }, 401),
    );
    expect(await fetchKindeState()).toEqual({
      success: false,
      error: "Not logged in",
      env: null,
    });
  });

  it("treats a 200 NOT_LOGGED_IN response as an unknown message", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({ message: "NOT_LOGGED_IN", error: null, env }),
    );
    expect(await fetchKindeState()).toEqual({
      success: false,
      error: "NOT_LOGGED_IN: An error occurred",
      env,
    });
  });

  it.each([false, true])(
    "retries once after REFRESH_IN_PROGRESS_OR_STALE (debug=%s)",
    async (debug) => {
      vi.useFakeTimers();
      try {
        mockConfig.isDebugMode = debug;
        const debugSpy = vi
          .spyOn(console, "debug")
          .mockImplementation(() => {});
        fetchSpy
          .mockResolvedValueOnce(
            jsonResponse({ message: "REFRESH_IN_PROGRESS_OR_STALE", env }, 409),
          )
          .mockResolvedValueOnce(
            jsonResponse({
              message: "OK",
              error: null,
              env,
              user: { id: "u" },
            }),
          );
        const pending = fetchKindeState();
        await vi.advanceTimersByTimeAsync(200);
        expect(await pending).toEqual({
          success: true,
          kindeState: { user: { id: "u" } },
          env,
        });
        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(debugSpy).toHaveBeenCalledTimes(debug ? 1 : 0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("does not retry REFRESH_IN_PROGRESS_OR_STALE more than once", async () => {
    vi.useFakeTimers();
    try {
      fetchSpy.mockImplementation(async () =>
        jsonResponse(
          { message: "REFRESH_IN_PROGRESS_OR_STALE", error: null, env },
          409,
        ),
      );
      const pending = fetchKindeState();
      await vi.advanceTimersByTimeAsync(200);
      expect(await pending).toEqual({
        success: false,
        error: "REFRESH_IN_PROGRESS_OR_STALE",
        env,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("formats unknown messages with error", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({ message: "WEIRD", error: "boom", env }),
    );
    expect(await fetchKindeState()).toEqual({
      success: false,
      error: "WEIRD: boom",
      env,
    });
  });

  it("formats unknown messages without error", async () => {
    fetchSpy.mockResolvedValue(jsonResponse({ message: "WEIRD", env }));
    expect((await fetchKindeState()) as any).toMatchObject({
      error: "WEIRD: An error occurred",
    });
  });

  it.each([
    [{ error: "bad", message: "M", env }, "bad", env],
    [{ message: "M" }, "M", null],
    [{}, "Failed to fetch Kinde state", null],
  ])("handles non-ok responses %#", async (body, error, expectedEnv) => {
    fetchSpy.mockResolvedValue(jsonResponse(body, 500));
    expect(await fetchKindeState()).toEqual({
      success: false,
      error,
      env: expectedEnv,
    });
  });

  it.each([false, true])(
    "handles network failures (debug=%s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      fetchSpy.mockRejectedValue(new Error("offline"));
      expect(await fetchKindeState()).toEqual({
        success: false,
        error: "Failed to fetch Kinde state",
        env: null,
      });
      expect(errSpy).toHaveBeenCalledTimes(debug ? 1 : 0);
    },
  );

  it.each([false, true])("handles invalid JSON (debug=%s)", async (debug) => {
    mockConfig.isDebugMode = debug;
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchSpy.mockResolvedValue(new Response("not json", { status: 200 }));
    expect(await fetchKindeState()).toEqual({
      success: false,
      error: "Failed to parse Kinde state response",
      env: null,
    });
    expect(errSpy).toHaveBeenCalledTimes(debug ? 1 : 0);
  });
});
