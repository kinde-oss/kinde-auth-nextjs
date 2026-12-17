import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  renderHook,
  waitFor,
  act,
  cleanup,
} from "@testing-library/react";
import React from "react";

// The .jsx source uses the classic JSX runtime without importing React.
(globalThis as any).React = React;

const mockConfig = vi.hoisted(() => ({
  apiPath: "/api/auth",
  isDebugMode: false,
  initialState: {
    isLoading: true,
    isAuthenticated: false,
    user: null,
    marker: "initial",
  },
}));
vi.mock("../config/index", () => ({
  config: mockConfig,
  routes: { setup: "setup" },
}));

import {
  KindeProvider,
  useKindeAuth,
  flagDataTypeMap,
} from "./OldAuthProvider";

const setupBody = {
  accessToken: { sub: "kp_1", aud: ["api"] },
  accessTokenEncoded: "at.raw",
  idToken: { sub: "kp_1", email: "jane@example.com" },
  idTokenRaw: "id.raw",
  featureFlags: {
    theme: { t: "s", v: "dark" },
    beta: { t: "b", v: true },
    limit: { t: "i", v: 7 },
    unset: { t: "s" },
  },
  organization: { orgCode: "org_1" },
  permissions: { permissions: ["read"], orgCode: "org_1" },
  user: { id: "kp_1", email: "jane@example.com" },
  userOrganizations: { orgCodes: ["org_1"] },
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const renderProvider = () => {
  const latest: { current: any } = { current: null };
  const Consumer = () => {
    latest.current = useKindeAuth();
    return null;
  };
  render(
    <KindeProvider>
      <Consumer />
    </KindeProvider>,
  );
  return latest;
};

describe("flagDataTypeMap", () => {
  it("maps legacy flag type codes", () => {
    expect(flagDataTypeMap).toEqual({
      s: "string",
      i: "integer",
      b: "boolean",
    });
  });
});

describe("useKindeAuth without provider", () => {
  it("returns the config initial state", () => {
    const { result } = renderHook(() => useKindeAuth());
    expect(result.current).toEqual(mockConfig.initialState);
  });
});

describe("OldAuthProvider KindeProvider", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchSpy = vi.fn(async () => jsonResponse(setupBody));
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    mockConfig.isDebugMode = false;
  });

  it("starts loading and unauthenticated", () => {
    fetchSpy.mockReturnValue(new Promise(() => {}));
    const state = renderProvider();
    expect(state.current.isLoading).toBe(true);
    expect(state.current.isAuthenticated).toBe(false);
    expect(state.current.user).toBeNull();
  });

  it("fetches the setup route and exposes the session", async () => {
    const state = renderProvider();
    await waitFor(() => expect(state.current.isAuthenticated).toBe(true));
    const s = state.current;

    expect(fetchSpy).toHaveBeenCalledWith("/api/auth/setup");
    expect(s.isLoading).toBe(false);
    expect(s.error).toBeUndefined();
    expect(s.user).toEqual(setupBody.user);
    expect(s.accessToken).toEqual(setupBody.accessToken);
    expect(s.accessTokenEncoded).toBe("at.raw");
    expect(s.accessTokenRaw).toBe("at.raw");
    expect(s.idToken).toEqual(setupBody.idToken);
    expect(s.permissions).toEqual(setupBody.permissions);
    expect(s.organization).toEqual(setupBody.organization);
    expect(s.userOrganizations).toEqual(setupBody.userOrganizations);

    expect(s.getAccessToken()).toEqual(setupBody.accessToken);
    expect(s.getAccessTokenRaw()).toBe("at.raw");
    expect(s.getToken()).toBe("at.raw");
    expect(s.getIdToken()).toEqual(setupBody.idToken);
    expect(s.getUser()).toEqual(setupBody.user);
    expect(s.getOrganization()).toEqual(setupBody.organization);
    expect(s.getPermissions()).toEqual(setupBody.permissions);
    expect(s.getUserOrganizations()).toEqual(setupBody.userOrganizations);
    expect(s.getPermission("read")).toEqual({
      isGranted: true,
      orgCode: "org_1",
    });
    expect(s.getPermission("write").isGranted).toBe(false);

    // getAccessTokenEncoded is placed in internal state but not exposed
    // via context.
    expect(s.getAccessTokenEncoded).toBeUndefined();

    expect(s.idTokenRaw).toBe("id.raw");
    expect(s.idTokenEncoded).toBe("id.raw");
    expect(s.getIdTokenRaw()).toBe("id.raw");
  });

  it("getPermission is not granted when permissions or organization are missing", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({ ...setupBody, permissions: {}, organization: null }),
    );
    const state = renderProvider();
    await waitFor(() => expect(state.current.isLoading).toBe(false));

    expect(state.current.getPermission("read")).toEqual({
      isGranted: false,
      orgCode: undefined,
    });
  });

  it("getClaim reads from access or id token", async () => {
    const state = renderProvider();
    await waitFor(() => expect(state.current.isAuthenticated).toBe(true));
    const { getClaim } = state.current;
    expect(getClaim("aud")).toEqual({ name: "aud", value: ["api"] });
    expect(getClaim("email", "id_token")).toEqual({
      name: "email",
      value: "jane@example.com",
    });
  });

  it("getClaim returns null when the token is missing", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({ ...setupBody, accessToken: null, idToken: null }),
    );
    const state = renderProvider();
    await waitFor(() => expect(state.current.isAuthenticated).toBe(true));
    expect(state.current.getClaim("aud")).toBeNull();
    expect(state.current.getClaim("email", "id_token")).toBeNull();
  });

  it("getFlag resolves values, defaults and errors", async () => {
    const state = renderProvider();
    await waitFor(() => expect(state.current.isAuthenticated).toBe(true));
    const { getFlag } = state.current;

    expect(getFlag("theme", "light", "s")).toEqual({
      code: "theme",
      type: "string",
      value: "dark",
      is_default: false,
      defaultValue: "light",
    });
    expect(getFlag("limit", 1)).toMatchObject({ type: "integer", value: 7 });
    expect(getFlag("missing", 3, "i")).toEqual({
      code: "missing",
      type: "integer",
      value: 3,
      is_default: true,
      defaultValue: 3,
    });
    expect(getFlag("unset", "fallback", "s")).toMatchObject({
      value: "fallback",
      is_default: true,
    });
    expect(() => getFlag("missing")).toThrow(
      "Flag missing was not found, and no default value has been provided",
    );
    expect(() => getFlag("theme", "x", "b")).toThrow(
      "Flag theme is of type string - requested type boolean",
    );
  });

  it("getFlag handles missing featureFlags", async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({ ...setupBody, featureFlags: undefined }),
    );
    const state = renderProvider();
    await waitFor(() => expect(state.current.isAuthenticated).toBe(true));
    expect(state.current.getFlag("x", true, "b").value).toBe(true);
  });

  it.each([false, true])(
    "typed flag getters return values and swallow errors (debug=%s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const state = renderProvider();
      await waitFor(() => expect(state.current.isAuthenticated).toBe(true));
      const s = state.current;

      expect(s.getBooleanFlag("beta", false)).toBe(true);
      expect(s.getStringFlag("theme", "light")).toBe("dark");
      expect(s.getIntegerFlag("limit", 0)).toBe(7);
      expect(s.getIntegerFlag("nope", 9)).toBe(9);

      expect(s.getBooleanFlag("theme", false)).toBeUndefined();
      expect(s.getStringFlag("beta", "x")).toBeUndefined();
      expect(s.getIntegerFlag("theme", 1)).toBeUndefined();
      expect(err).toHaveBeenCalledTimes(debug ? 3 : 0);
    },
  );

  it.each([false, true])(
    "records an error when fetch rejects (debug=%s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      fetchSpy.mockRejectedValue(new Error("offline"));
      const state = renderProvider();
      await waitFor(() => expect(state.current.isLoading).toBe(false));
      expect(state.current.error).toBeInstanceOf(Error);
      expect(state.current.error.message).toBe("Failed to fetch token");
      expect(state.current.isAuthenticated).toBe(false);
      expect(err).toHaveBeenCalledTimes(debug ? 1 : 0);
    },
  );

  it("records an error on 401", async () => {
    fetchSpy.mockResolvedValue(jsonResponse({}, 401));
    const state = renderProvider();
    await waitFor(() => expect(state.current.isLoading).toBe(false));
    expect(state.current.error.message).toBe("Failed to fetch token");
    expect(state.current.isAuthenticated).toBe(false);
  });

  it("stops loading without error on other non-ok responses", async () => {
    fetchSpy.mockResolvedValue(jsonResponse({}, 500));
    const state = renderProvider();
    await waitFor(() => expect(state.current.isLoading).toBe(false));
    expect(state.current.error).toBeUndefined();
    expect(state.current.isAuthenticated).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("refreshData re-fetches the session", async () => {
    const state = renderProvider();
    await waitFor(() => expect(state.current.isAuthenticated).toBe(true));
    const calls = fetchSpy.mock.calls.length;

    fetchSpy.mockResolvedValue(
      jsonResponse({ ...setupBody, user: { id: "kp_2" } }),
    );
    await act(async () => {
      state.current.refreshData();
    });
    await waitFor(() => expect(state.current.user).toEqual({ id: "kp_2" }));
    expect(fetchSpy.mock.calls.length).toBe(calls + 1);
  });
});
