import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const sessionSync = vi.hoisted(() => ({
  useSessionSync: vi.fn(),
  state: {} as any,
  refetch: vi.fn(),
}));
vi.mock("../internal/use-session-sync", () => ({
  useSessionSync: sessionSync.useSessionSync,
}));

const getRefreshTokensServerAction = vi.hoisted(() => vi.fn());
vi.mock("../../utils", () => ({ getRefreshTokensServerAction }));

import { useProviderlessKindeAuth } from "./use-providerless-kinde-auth";
import { DefaultKindeNextClientState } from "../../constants";

describe("useProviderlessKindeAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionSync.state = { ...DefaultKindeNextClientState };
    sessionSync.useSessionSync.mockImplementation(() => ({
      getFetchedState: () => sessionSync.state,
      refetch: sessionSync.refetch,
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("uses session sync without auto refresh and builds client state", () => {
    sessionSync.state = {
      ...DefaultKindeNextClientState,
      isLoading: false,
      user: { id: "u1" },
      accessTokenEncoded: "at",
      permissions: { permissions: ["p"], orgCode: "o" },
      organization: { orgCode: "o" },
    };
    const { result } = renderHook(() => useProviderlessKindeAuth());
    expect(sessionSync.useSessionSync).toHaveBeenCalledWith(false);
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.getUser()).toEqual({ id: "u1" });
    expect(result.current.accessTokenRaw).toBe("at");
    expect(result.current.getPermission("p")).toEqual({
      isGranted: true,
      orgCode: "o",
    });
  });

  it.each([
    [{ NEXT_PUBLIC_KINDE_AUTH_API_PATH: "/a" }],
    [{ NEXT_PUBLIC_KINDE_AUTH_API_PATH: "", KINDE_AUTH_API_PATH: "/b" }],
    [{ NEXT_PUBLIC_KINDE_AUTH_API_PATH: "", KINDE_AUTH_API_PATH: "" }],
  ])("renders with api path env %j", (envVars) => {
    for (const [k, v] of Object.entries(envVars)) vi.stubEnv(k, v);
    const { result } = renderHook(() => useProviderlessKindeAuth());
    expect(result.current.isAuthenticated).toBe(false);
  });

  it("refreshData refreshes tokens then refetches", async () => {
    const order: string[] = [];
    const action = vi.fn(async () => {
      order.push("refresh");
    });
    sessionSync.refetch.mockImplementation(async () => {
      order.push("refetch");
    });
    getRefreshTokensServerAction.mockResolvedValue(action);
    const { result } = renderHook(() => useProviderlessKindeAuth("/custom"));
    await act(async () => {
      await result.current.refreshData();
    });
    expect(order).toEqual(["refresh", "refetch"]);
  });

  it("refreshData warns when the server action is unavailable", async () => {
    getRefreshTokensServerAction.mockResolvedValue(null);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { result } = renderHook(() => useProviderlessKindeAuth());
    await act(async () => {
      await result.current.refreshData();
    });
    expect(sessionSync.refetch).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("refreshData is only available"),
    );
  });
});
