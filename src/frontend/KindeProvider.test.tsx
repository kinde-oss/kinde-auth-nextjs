import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

const mockConfig = vi.hoisted(() => ({
  apiPath: "/api/auth",
  isDebugMode: false,
}));
vi.mock("../config/index", () => ({ config: mockConfig }));

const sync = vi.hoisted(() => ({
  value: {} as any,
  refreshHandler: vi.fn(),
}));
vi.mock("./hooks/internal/use-session-sync", () => ({
  useSessionSync: () => sync.value,
}));

const clientStorage = vi.hoisted(() => ({ id: "client-storage" }));
vi.mock("./store", () => ({ clientStorage }));

const storageSettings = vi.hoisted(() => ({ onRefreshHandler: undefined }));
vi.mock("@kinde-oss/kinde-auth-react/utils", () => ({ storageSettings }));

const reactProvider = vi.hoisted(() => ({ props: null as any }));
vi.mock("@kinde-oss/kinde-auth-react", () => ({
  TimeoutActivityType: { preWarning: "preWarning", timeout: "timeout" },
  KindeProvider: (props: any) => {
    reactProvider.props = props;
    return <div data-testid="react-provider">{props.children}</div>;
  },
}));

import { KindeProvider } from "./KindeProvider";

const env = {
  clientId: "cid",
  issuerUrl: "https://iss.kinde.com",
  redirectUrl: "https://app/cb",
};

describe("KindeProvider", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    reactProvider.props = null;
    storageSettings.onRefreshHandler = undefined;
    sync.refreshHandler = vi.fn(async () => ({ success: true }));
    sync.value = {
      loading: false,
      config: env,
      refreshHandler: sync.refreshHandler,
    };
    fetchSpy = vi.fn(async () => new Response(null));
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    mockConfig.isDebugMode = false;
  });

  it("renders the react provider with the fetched config", () => {
    render(
      <KindeProvider>
        <span>child</span>
      </KindeProvider>,
    );
    expect(screen.getByText("child")).toBeTruthy();
    expect(reactProvider.props).toMatchObject({
      clientId: "cid",
      domain: "https://iss.kinde.com",
      redirectUri: "https://app/cb",
      store: clientStorage,
      forceChildrenRender: true,
      activityTimeout: undefined,
    });
    expect(storageSettings.onRefreshHandler).toBe(sync.refreshHandler);
  });

  it("renders children with empty config values while loading", () => {
    sync.value = { ...sync.value, loading: true, config: null };
    render(
      <KindeProvider>
        <span>child</span>
      </KindeProvider>,
    );
    expect(screen.getByText("child")).toBeTruthy();
    expect(reactProvider.props).toMatchObject({
      clientId: "",
      domain: "",
      redirectUri: "",
    });
  });

  it("renders nothing while loading when waitForInitialLoad is set", () => {
    sync.value = { ...sync.value, loading: true, config: null };
    const { container } = render(
      <KindeProvider waitForInitialLoad>
        <span>child</span>
      </KindeProvider>,
    );
    expect(container.innerHTML).toBe("");
    expect(reactProvider.props).toBeNull();
  });

  it("renders nothing and logs when config failed to load", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    sync.value = { ...sync.value, loading: false, config: null };
    const { container } = render(
      <KindeProvider>
        <span>child</span>
      </KindeProvider>,
    );
    expect(container.innerHTML).toBe("");
    expect(err).toHaveBeenCalledWith("[KindeProvider] Failed to fetch config");
  });

  describe("activityTimeout", () => {
    const renderWith = (activityTimeout: any) => {
      render(
        <KindeProvider activityTimeout={activityTimeout}>
          <span>child</span>
        </KindeProvider>,
      );
      return reactProvider.props.activityTimeout;
    };

    it("passes through options and wraps onTimeout", () => {
      const onTimeout = vi.fn();
      const wrapped = renderWith({ timeoutMinutes: 5, onTimeout });
      expect(wrapped.timeoutMinutes).toBe(5);
      expect(wrapped.onTimeout).not.toBe(onTimeout);
    });

    it("on timeout calls user callback, ends session and refreshes", async () => {
      const calls: string[] = [];
      const onTimeout = vi.fn(async () => {
        calls.push("user");
      });
      fetchSpy.mockImplementation(async () => {
        calls.push("fetch");
        return new Response(null);
      });
      sync.refreshHandler.mockImplementation(async () => {
        calls.push("refresh");
      });
      const wrapped = renderWith({ timeoutMinutes: 1, onTimeout });
      await wrapped.onTimeout("timeout");
      expect(onTimeout).toHaveBeenCalledWith("timeout");
      expect(fetchSpy).toHaveBeenCalledWith("/api/auth/end_session");
      expect(calls).toEqual(["user", "fetch", "refresh"]);
    });

    it("on preWarning only calls the user callback", async () => {
      const onTimeout = vi.fn();
      const wrapped = renderWith({ timeoutMinutes: 1, onTimeout });
      await wrapped.onTimeout("preWarning");
      expect(onTimeout).toHaveBeenCalledWith("preWarning");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(sync.refreshHandler).not.toHaveBeenCalled();
    });

    it("works without a user callback", async () => {
      const wrapped = renderWith({ timeoutMinutes: 1 });
      await wrapped.onTimeout("timeout");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(sync.refreshHandler).toHaveBeenCalledTimes(1);
    });

    it.each([false, true])(
      "continues ending the session when the user callback throws (debug=%s)",
      async (debug) => {
        mockConfig.isDebugMode = debug;
        const err = vi.spyOn(console, "error").mockImplementation(() => {});
        const boom = new Error("user boom");
        const wrapped = renderWith({
          timeoutMinutes: 1,
          onTimeout: () => {
            throw boom;
          },
        });
        await expect(wrapped.onTimeout("timeout")).resolves.toBeUndefined();
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(sync.refreshHandler).toHaveBeenCalledTimes(1);
        if (debug) {
          expect(err).toHaveBeenCalledWith(
            "[KindeProvider] activityTimeout.onTimeout failed",
            boom,
          );
        } else {
          expect(err).not.toHaveBeenCalled();
        }
      },
    );

    it.each([false, true])(
      "swallows end session failures (debug=%s)",
      async (debug) => {
        mockConfig.isDebugMode = debug;
        const err = vi.spyOn(console, "error").mockImplementation(() => {});
        const boom = new Error("network");
        fetchSpy.mockRejectedValue(boom);
        const wrapped = renderWith({ timeoutMinutes: 1 });
        await expect(wrapped.onTimeout("timeout")).resolves.toBeUndefined();
        expect(sync.refreshHandler).not.toHaveBeenCalled();
        if (debug) {
          expect(err).toHaveBeenCalledWith(
            "[KindeProvider] Failed to end session:",
            boom,
          );
        } else {
          expect(err).not.toHaveBeenCalled();
        }
      },
    );
  });
});
