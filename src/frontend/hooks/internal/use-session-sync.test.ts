import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
vi.mock("../../../config/index", () => ({ config: mockConfig }));

const fetchKindeState = vi.hoisted(() => vi.fn());
vi.mock("../../utils", () => ({ fetchKindeState }));

const clientStorage = vi.hoisted(() => ({
  destroySession: vi.fn(async () => {}),
  setItems: vi.fn(async () => {}),
}));
vi.mock("../../store", () => ({ clientStorage }));

const reactUtils = vi.hoisted(() => ({
  getDecodedToken: vi.fn(),
  setRefreshTimer: vi.fn(),
}));
vi.mock("@kinde-oss/kinde-auth-react/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...reactUtils,
}));

import { StorageKeys } from "@kinde-oss/kinde-auth-react/utils";
import { calculateExpirySeconds, useSessionSync } from "./use-session-sync";
import { DefaultKindeNextClientState } from "../../constants";

const env = { clientId: "cid", issuerUrl: "https://iss", redirectUrl: "/cb" };
const kindeState = {
  accessToken: { sub: "u" },
  accessTokenEncoded: "at.raw",
  idToken: { sub: "u" },
  idTokenRaw: "id.raw",
  featureFlags: {},
  isAuthenticated: true,
  organization: null,
  permissions: null,
  user: { id: "u" },
  userOrganizations: null,
};

const ok = () => ({ success: true, kindeState, env });
const fail = (error = "Not logged in") => ({ success: false, error, env });

describe("calculateExpirySeconds", () => {
  afterEach(() => vi.useRealTimers());

  it("returns null when there is no access token", async () => {
    reactUtils.getDecodedToken.mockResolvedValueOnce(null);
    expect(await calculateExpirySeconds()).toBeNull();
    expect(reactUtils.getDecodedToken).toHaveBeenCalledWith("accessToken");
  });

  it("returns seconds until expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000 * 1000));
    reactUtils.getDecodedToken.mockResolvedValueOnce({ exp: 1_000_300 });
    expect(await calculateExpirySeconds()).toBe(300);
  });
});

describe("useSessionSync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reactUtils.getDecodedToken.mockResolvedValue({
      exp: Math.floor(Date.now() / 1000) + 120,
    });
  });
  afterEach(() => {
    mockConfig.isDebugMode = false;
    vi.restoreAllMocks();
  });

  it("starts loading with default state", () => {
    fetchKindeState.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useSessionSync());
    expect(result.current.loading).toBe(true);
    expect(result.current.config).toBeNull();
    expect(result.current.getFetchedState()).toEqual(
      DefaultKindeNextClientState,
    );
  });

  it("stores tokens, schedules refresh and exposes state on success", async () => {
    fetchKindeState.mockResolvedValue(ok());
    const { result } = renderHook(() => useSessionSync());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.config).toEqual(env);
    expect(clientStorage.setItems).toHaveBeenCalledWith({
      [StorageKeys.accessToken]: "at.raw",
      [StorageKeys.idToken]: "id.raw",
    });
    expect(reactUtils.setRefreshTimer).toHaveBeenCalledTimes(1);
    const [expiry, handler] = reactUtils.setRefreshTimer.mock.calls[0];
    expect(expiry).toBeGreaterThanOrEqual(119);
    expect(expiry).toBeLessThanOrEqual(120);
    // the scheduled handler is the hook's refresh handler (re-created per render)
    expect(handler).toBeTypeOf("function");
    fetchKindeState.mockClear();
    await act(async () => {
      expect(await handler()).toMatchObject({ success: true });
    });
    expect(fetchKindeState).toHaveBeenCalledTimes(1);
    expect(result.current.getFetchedState()).toEqual({
      ...kindeState,
      isLoading: false,
      error: null,
    });
    expect(clientStorage.destroySession).not.toHaveBeenCalled();
  });

  it("does not schedule refresh when auto refresh is disabled", async () => {
    fetchKindeState.mockResolvedValue(ok());
    const { result } = renderHook(() => useSessionSync(false));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(reactUtils.getDecodedToken).not.toHaveBeenCalled();
    expect(reactUtils.setRefreshTimer).not.toHaveBeenCalled();
    expect(result.current.getFetchedState().user).toEqual({ id: "u" });
  });

  it("does not schedule refresh when expiry cannot be computed", async () => {
    reactUtils.getDecodedToken.mockResolvedValue(null);
    fetchKindeState.mockResolvedValue(ok());
    const { result } = renderHook(() => useSessionSync());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(reactUtils.setRefreshTimer).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "destroys the session and records the error on failure (debug=%s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      fetchKindeState.mockResolvedValue(fail("Not logged in"));
      const { result } = renderHook(() => useSessionSync());
      await waitFor(() => expect(result.current.loading).toBe(false));

      expect(clientStorage.destroySession).toHaveBeenCalledTimes(1);
      expect(clientStorage.setItems).not.toHaveBeenCalled();
      expect(result.current.config).toEqual(env);
      expect(result.current.getFetchedState()).toEqual({
        ...DefaultKindeNextClientState,
        isLoading: false,
        error: "Not logged in",
      });
      if (debug) {
        expect(logSpy).toHaveBeenCalledWith(
          "setupResponse unsuccessful",
          fail("Not logged in"),
        );
      } else {
        expect(logSpy).not.toHaveBeenCalled();
      }
    },
  );

  it("refetch returns tokens on success and the error on failure", async () => {
    fetchKindeState.mockResolvedValue(ok());
    const { result } = renderHook(() => useSessionSync());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let res: unknown;
    await act(async () => {
      res = await result.current.refetch();
    });
    expect(res).toEqual({
      success: true,
      [StorageKeys.accessToken]: "at.raw",
      [StorageKeys.idToken]: "id.raw",
    });

    fetchKindeState.mockResolvedValue(fail("boom"));
    await act(async () => {
      res = await result.current.refetch();
    });
    expect(res).toEqual({ success: false, error: "boom" });
    expect(result.current.getFetchedState().error).toBe("boom");
  });

  it("refreshHandler returns new tokens and reschedules on success", async () => {
    fetchKindeState.mockResolvedValue(ok());
    const { result } = renderHook(() => useSessionSync());
    await waitFor(() => expect(result.current.loading).toBe(false));
    reactUtils.setRefreshTimer.mockClear();

    fetchKindeState.mockResolvedValue({
      success: true,
      kindeState: {
        ...kindeState,
        accessTokenEncoded: "at.new",
        idTokenRaw: "id.new",
      },
      env,
    });
    let res: unknown;
    await act(async () => {
      res = await result.current.refreshHandler();
    });
    expect(res).toEqual({
      success: true,
      idToken: "id.new",
      accessToken: "at.new",
    });
    expect(clientStorage.setItems).toHaveBeenLastCalledWith({
      [StorageKeys.accessToken]: "at.new",
      [StorageKeys.idToken]: "id.new",
    });
    expect(reactUtils.setRefreshTimer).toHaveBeenCalledTimes(1);
    expect(result.current.getFetchedState().accessTokenEncoded).toBe("at.new");
  });

  it("refreshHandler clears the session on failure", async () => {
    fetchKindeState.mockResolvedValue(ok());
    const { result } = renderHook(() => useSessionSync());
    await waitFor(() => expect(result.current.loading).toBe(false));

    fetchKindeState.mockResolvedValue(fail());
    let res: unknown;
    await act(async () => {
      res = await result.current.refreshHandler();
    });
    expect(res).toEqual({
      success: false,
      error: "User is unauthenticated or refresh failed",
    });
    expect(clientStorage.destroySession).toHaveBeenCalledTimes(1);
    expect(result.current.getFetchedState()).toEqual({
      ...DefaultKindeNextClientState,
      isLoading: false,
      error: "User is unauthenticated or refresh failed",
    });
  });
});
