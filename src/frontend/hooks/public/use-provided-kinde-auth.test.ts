import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

const reactAuth = vi.hoisted(() => ({ current: {} as any }));
vi.mock("@kinde-oss/kinde-auth-react", () => ({
  useKindeAuth: () => reactAuth.current,
}));

const getRefreshTokensServerAction = vi.hoisted(() => vi.fn());
vi.mock("../../utils", () => ({ getRefreshTokensServerAction }));

import { useProvidedKindeAuth } from "./use-provided-kinde-auth";

const b64url = (obj: unknown) =>
  Buffer.from(JSON.stringify(obj)).toString("base64url");
const makeJwt = (payload: unknown) =>
  `${b64url({ alg: "none" })}.${b64url(payload)}.sig`;

const accessJwt = makeJwt({
  sub: "kp_1",
  org_code: "org_1",
  permissions: ["read"],
  feature_flags: { beta: { t: "b", v: true } },
});
const idJwt = makeJwt({ sub: "kp_1", email: "jane@example.com" });

describe("useProvidedKindeAuth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reactAuth.current = {
      getAccessToken: vi.fn(async () => accessJwt),
      getIdToken: vi.fn(async () => idJwt),
      isLoading: false,
      isAuthenticated: true,
    };
  });
  afterEach(() => vi.restoreAllMocks());

  it("starts with default unauthenticated state", () => {
    reactAuth.current.getAccessToken = vi.fn(() => new Promise(() => {}));
    const { result } = renderHook(() => useProvidedKindeAuth());
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.isLoading).toBe(true);
    expect(result.current.user).toBeNull();
  });

  it("transforms the react SDK state into the Next state", async () => {
    const { result } = renderHook(() => useProvidedKindeAuth());
    await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.accessTokenRaw).toBe(accessJwt);
    expect(result.current.getIdTokenRaw()).toBe(idJwt);
    expect(result.current.user).toMatchObject({
      id: "kp_1",
      email: "jane@example.com",
    });
    expect(result.current.getPermission("read")).toEqual({
      isGranted: true,
      orgCode: "org_1",
    });
    expect(result.current.getBooleanFlag("beta", false)).toBe(true);
  });

  it("stays loading while the react SDK is authenticated but tokens are missing", async () => {
    reactAuth.current.getAccessToken = vi.fn(async () => undefined);
    reactAuth.current.getIdToken = vi.fn(async () => undefined);
    const { result } = renderHook(() => useProvidedKindeAuth());
    await waitFor(() =>
      expect(reactAuth.current.getIdToken).toHaveBeenCalled(),
    );
    await act(async () => {});
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.user).toBeNull();
  });

  it("refreshData calls the server action when available", async () => {
    const action = vi.fn(async () => {});
    getRefreshTokensServerAction.mockResolvedValue(action);
    const { result } = renderHook(() => useProvidedKindeAuth());
    await act(async () => {
      await result.current.refreshData();
    });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("refreshData warns when the server action is unavailable", async () => {
    getRefreshTokensServerAction.mockResolvedValue(null);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { result } = renderHook(() => useProvidedKindeAuth());
    await act(async () => {
      await result.current.refreshData();
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("refreshData is only available"),
    );
  });
});
