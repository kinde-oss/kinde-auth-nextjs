import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const fetchKindeState = vi.hoisted(() => vi.fn());
const destroySession = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const setItems = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const setRefreshTimer = vi.hoisted(() => vi.fn());
const clearRefreshTimer = vi.hoisted(() => vi.fn());
const getDecodedToken = vi.hoisted(() => vi.fn());
const sessionHandlerRef = vi.hoisted(() => ({
  current: null as null | ((event: { type: string }) => void | Promise<void>),
}));

vi.mock("../../src/frontend/utils", () => ({
  fetchKindeState,
}));

vi.mock("../../src/frontend/store", () => ({
  clientStorage: {
    destroySession,
    setItems,
  },
}));

vi.mock("../../src/config/index", () => ({
  config: { isDebugMode: false },
}));

vi.mock("@kinde-oss/kinde-auth-react/utils", () => ({
  StorageKeys: {
    accessToken: "accessToken",
    idToken: "idToken",
  },
  setRefreshTimer,
  clearRefreshTimer,
  getDecodedToken,
}));

vi.mock("../../src/frontend/sessionChannel", () => ({
  subscribeSessionEvents: (
    handler: (event: { type: string }) => void | Promise<void>,
  ) => {
    sessionHandlerRef.current = handler;
    return () => {
      sessionHandlerRef.current = null;
    };
  },
}));

import { useSessionSync } from "../../src/frontend/hooks/internal/use-session-sync";

const ENV = {
  clientId: "client_123",
  issuerUrl: "https://example.kinde.com",
  redirectUrl: "http://localhost:3000",
};

const loggedInState = {
  accessToken: { sub: "user_1" },
  accessTokenEncoded: "access.jwt",
  idToken: { sub: "user_1" },
  idTokenRaw: "id.jwt",
  featureFlags: {},
  organization: null,
  permissions: null,
  user: { id: "user_1" },
  userOrganizations: null,
  isAuthenticated: true,
};

describe("useSessionSync — cross-tab and focus sync", () => {
  const setDocumentVisible = async () => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await Promise.resolve();
    await Promise.resolve();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    sessionHandlerRef.current = null;
    destroySession.mockResolvedValue(undefined);
    setItems.mockResolvedValue(undefined);
    getDecodedToken.mockResolvedValue({
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    fetchKindeState.mockResolvedValue({
      success: true,
      kindeState: loggedInState,
      env: ENV,
    });
  });

  it("clears client session when logged_out is received", async () => {
    const { result } = renderHook(() => useSessionSync());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(sessionHandlerRef.current).toBeTypeOf("function");

    await act(async () => {
      await sessionHandlerRef.current?.({ type: "logged_out" });
    });

    expect(clearRefreshTimer).toHaveBeenCalled();
    expect(destroySession).toHaveBeenCalled();
    expect(result.current.getFetchedState().isAuthenticated).toBe(false);
    expect(result.current.getFetchedState().error).toBeNull();
  });

  it("does not restore stale state when logged_out arrives during setup", async () => {
    let resolveSetup: (value: unknown) => void = () => {};
    const pendingSetup = new Promise((resolve) => {
      resolveSetup = resolve;
    });

    fetchKindeState.mockReturnValueOnce(
      Promise.resolve({
        success: true,
        kindeState: loggedInState,
        env: ENV,
      }),
    );

    const { result } = renderHook(() => useSessionSync());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    fetchKindeState.mockReturnValueOnce(pendingSetup);

    await act(async () => {
      void result.current.refetch();
    });

    await act(async () => {
      await sessionHandlerRef.current?.({ type: "logged_out" });
    });

    expect(result.current.getFetchedState().isAuthenticated).toBe(false);

    await act(async () => {
      resolveSetup({
        success: true,
        kindeState: {
          ...loggedInState,
          accessTokenEncoded: "stale.access.jwt",
          idTokenRaw: "stale.id.jwt",
        },
        env: ENV,
      });
      await pendingSetup;
      await Promise.resolve();
    });

    expect(result.current.getFetchedState().isAuthenticated).toBe(false);
    expect(result.current.getFetchedState().accessTokenEncoded).toBeNull();
  });

  it("does not restore stale state when logged_out arrives while tokens are being written", async () => {
    const { result } = renderHook(() => useSessionSync());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    let resolveSetItems: (value: unknown) => void = () => {};
    const pendingSetItems = new Promise((resolve) => {
      resolveSetItems = resolve;
    });
    setItems.mockReturnValueOnce(pendingSetItems);

    fetchKindeState.mockResolvedValueOnce({
      success: true,
      kindeState: {
        ...loggedInState,
        accessTokenEncoded: "stale.access.jwt",
        idTokenRaw: "stale.id.jwt",
      },
      env: ENV,
    });

    await act(async () => {
      void result.current.refetch();
    });

    await waitFor(() => {
      expect(setItems).toHaveBeenCalled();
    });

    await act(async () => {
      await sessionHandlerRef.current?.({ type: "logged_out" });
    });

    expect(result.current.getFetchedState().isAuthenticated).toBe(false);

    await act(async () => {
      resolveSetItems(undefined);
      await pendingSetItems;
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.getFetchedState().isAuthenticated).toBe(false);
    expect(result.current.getFetchedState().accessTokenEncoded).toBeNull();
    expect(destroySession).toHaveBeenCalled();
  });

  it("settles initial loading when logged_out arrives during the first setup", async () => {
    let resolveSetup: (value: unknown) => void = () => {};
    const pendingSetup = new Promise((resolve) => {
      resolveSetup = resolve;
    });

    fetchKindeState.mockReturnValueOnce(pendingSetup);

    const { result } = renderHook(() => useSessionSync());

    await act(async () => {
      await sessionHandlerRef.current?.({ type: "logged_out" });
    });

    await act(async () => {
      resolveSetup({
        success: true,
        kindeState: loggedInState,
        env: ENV,
      });
      await pendingSetup;
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    expect(result.current.config).toEqual(ENV);
    expect(result.current.getFetchedState().isAuthenticated).toBe(false);
  });

  it("does not restore stale state when logged_out arrives during refresh", async () => {
    const { result } = renderHook(() => useSessionSync());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    let resolveRefresh: (value: unknown) => void = () => {};
    const pendingRefresh = new Promise((resolve) => {
      resolveRefresh = resolve;
    });

    fetchKindeState.mockReturnValueOnce(pendingRefresh);

    let refreshPromise: Promise<unknown> = Promise.resolve();
    await act(async () => {
      refreshPromise = result.current.refreshHandler();
    });

    await act(async () => {
      await sessionHandlerRef.current?.({ type: "logged_out" });
    });

    let refreshResult: unknown;
    await act(async () => {
      resolveRefresh({
        success: true,
        kindeState: {
          ...loggedInState,
          accessTokenEncoded: "stale.access.jwt",
          idTokenRaw: "stale.id.jwt",
        },
        env: ENV,
      });
      refreshResult = await refreshPromise;
    });

    expect(refreshResult).toMatchObject({ success: false });
    expect(result.current.getFetchedState().isAuthenticated).toBe(false);
    expect(result.current.getFetchedState().accessTokenEncoded).toBeNull();
  });

  it("does not restore session on focus while cookies are still valid after logged_out", async () => {
    const { result } = renderHook(() => useSessionSync());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await sessionHandlerRef.current?.({ type: "logged_out" });
    });

    expect(result.current.getFetchedState().isAuthenticated).toBe(false);

    const setItemsAfterLogout = setItems.mock.calls.length;
    fetchKindeState.mockResolvedValue({
      success: true,
      kindeState: {
        ...loggedInState,
        accessTokenEncoded: "access.jwt.still-valid-cookies",
        idTokenRaw: "id.jwt.still-valid-cookies",
      },
      env: ENV,
    });

    await act(async () => {
      await setDocumentVisible();
    });

    await waitFor(() => {
      expect(fetchKindeState.mock.calls.length).toBeGreaterThan(1);
    });

    expect(result.current.getFetchedState().isAuthenticated).toBe(false);
    expect(result.current.getFetchedState().accessTokenEncoded).toBeNull();
    expect(setItems.mock.calls.length).toBe(setItemsAfterLogout);
  });

  it("allows cookie revalidation again after /setup reports logged out", async () => {
    const { result } = renderHook(() => useSessionSync());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    await act(async () => {
      await sessionHandlerRef.current?.({ type: "logged_out" });
    });

    fetchKindeState.mockResolvedValue({
      success: false,
      error: "Not logged in",
      env: ENV,
    });

    await act(async () => {
      await setDocumentVisible();
    });

    await waitFor(() => {
      expect(result.current.getFetchedState().isAuthenticated).toBe(false);
    });

    fetchKindeState.mockResolvedValue({
      success: true,
      kindeState: {
        ...loggedInState,
        accessTokenEncoded: "access.jwt.relogin",
        idTokenRaw: "id.jwt.relogin",
      },
      env: ENV,
    });

    await act(async () => {
      await setDocumentVisible();
    });

    await waitFor(() => {
      expect(result.current.getFetchedState().accessTokenEncoded).toBe(
        "access.jwt.relogin",
      );
    });

    expect(result.current.getFetchedState().isAuthenticated).toBe(true);
  });

  it("revalidates via setup on visibilitychange to visible", async () => {
    const { result } = renderHook(() => useSessionSync());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    const initialCalls = fetchKindeState.mock.calls.length;

    fetchKindeState.mockResolvedValue({
      success: false,
      error: "Not logged in",
      env: ENV,
    });

    await act(async () => {
      await setDocumentVisible();
    });

    await waitFor(() => {
      expect(fetchKindeState.mock.calls.length).toBeGreaterThan(initialCalls);
      expect(result.current.getFetchedState().isAuthenticated).toBe(false);
    });

    expect(destroySession).toHaveBeenCalled();
  });

  it("updates tokens when focus revalidate succeeds", async () => {
    const { result } = renderHook(() => useSessionSync());

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });

    fetchKindeState.mockResolvedValue({
      success: true,
      kindeState: {
        ...loggedInState,
        accessTokenEncoded: "access.jwt.refreshed",
        idTokenRaw: "id.jwt.refreshed",
      },
      env: ENV,
    });

    await act(async () => {
      await setDocumentVisible();
    });

    await waitFor(() => {
      expect(result.current.getFetchedState().accessTokenEncoded).toBe(
        "access.jwt.refreshed",
      );
    });

    expect(setItems).toHaveBeenCalled();
  });

  describe("refresh timer", () => {
    const now = 1_800_000_000_000;

    beforeEach(() => {
      vi.spyOn(Date, "now").mockReturnValue(now);
      getDecodedToken.mockResolvedValue({ exp: now / 1000 + 3600 });
      // Mirrors js-utils, which throws for a non-positive duration.
      setRefreshTimer.mockImplementation((seconds: number) => {
        if (seconds <= 0) throw new Error("Timer duration must be positive");
      });
    });

    afterEach(() => {
      vi.mocked(Date.now).mockRestore();
      setRefreshTimer.mockReset();
    });

    it("schedules a refresh for the remaining token lifetime", async () => {
      const { result } = renderHook(() => useSessionSync());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      expect(setRefreshTimer).toHaveBeenCalledTimes(1);
      expect(setRefreshTimer).toHaveBeenCalledWith(3600, expect.any(Function));
    });

    it.each([
      ["has expired", -60],
      ["expires now", 0],
    ])(
      "does not schedule a refresh when the access token %s",
      async (_, secondsLeft) => {
        getDecodedToken.mockResolvedValue({ exp: now / 1000 + secondsLeft });

        const { result } = renderHook(() => useSessionSync());

        await waitFor(() => {
          expect(result.current.loading).toBe(false);
        });

        expect(setRefreshTimer).not.toHaveBeenCalled();
        expect(result.current.getFetchedState().isAuthenticated).toBe(true);
        expect(result.current.getFetchedState().error).toBeNull();
      },
    );

    it("applies the revalidated state when the token expired while the tab was hidden", async () => {
      const { result } = renderHook(() => useSessionSync());

      await waitFor(() => {
        expect(result.current.loading).toBe(false);
      });

      getDecodedToken.mockResolvedValue({ exp: now / 1000 - 60 });
      fetchKindeState.mockResolvedValue({
        success: true,
        kindeState: {
          ...loggedInState,
          accessTokenEncoded: "access.jwt.resumed",
        },
        env: ENV,
      });

      await act(async () => {
        await setDocumentVisible();
      });

      await waitFor(() => {
        expect(result.current.getFetchedState().accessTokenEncoded).toBe(
          "access.jwt.resumed",
        );
      });

      expect(setRefreshTimer).toHaveBeenCalledTimes(1);
    });
  });
});
