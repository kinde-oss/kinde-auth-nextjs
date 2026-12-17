import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockGetAccessToken = vi.hoisted(() => vi.fn());
const mockUtils = vi.hoisted(() => {
  const instances: any[] = [];
  class MemoryStorage {
    items: Record<string, unknown> = {};
    destroySession = vi.fn();
    constructor() {
      instances.push(this);
    }
    async setSessionItem(key: string, value: unknown) {
      this.items[key] = value;
    }
  }
  return {
    instances,
    MemoryStorage,
    StorageKeys: { accessToken: "accessToken" },
    setActiveStorage: vi.fn(),
    clearActiveStorage: vi.fn(),
    getEntitlements: vi.fn(),
  };
});

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("../utils/getAccessToken", () => ({
  getAccessToken: mockGetAccessToken,
}));
vi.mock("@kinde-oss/kinde-auth-react/utils", () => mockUtils);

import { getEntitlementsFactory } from "./getEntitlements";

describe("getEntitlementsFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUtils.instances.length = 0;
    mockConfig.isDebugMode = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null when there is no access token", async () => {
    mockGetAccessToken.mockResolvedValue(null);

    expect(await getEntitlementsFactory(undefined, undefined)()).toBeNull();
    expect(mockUtils.getEntitlements).not.toHaveBeenCalled();
  });

  it("fetches entitlements using a temporary memory store", async () => {
    const entitlements = { data: { entitlements: [] } };
    mockGetAccessToken.mockResolvedValue("access.token");
    mockUtils.getEntitlements.mockImplementation(async () => {
      // store must be active with the token when the util runs
      const store = mockUtils.instances[0];
      expect(mockUtils.setActiveStorage).toHaveBeenCalledWith(store);
      expect(store.items.accessToken).toBe("access.token");
      expect(mockUtils.clearActiveStorage).not.toHaveBeenCalled();
      return entitlements;
    });
    const req = {} as any;
    const res = {} as any;

    const result = await getEntitlementsFactory(req, res)();

    expect(mockGetAccessToken).toHaveBeenCalledWith(req, res);
    expect(result).toBe(entitlements);
    expect(mockUtils.clearActiveStorage).toHaveBeenCalled();
    expect(mockUtils.instances[0].destroySession).toHaveBeenCalled();
  });

  it.each([false, true])("returns null on error (debug %s)", async (debug) => {
    mockConfig.isDebugMode = debug;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("fail");
    mockGetAccessToken.mockResolvedValue("access.token");
    mockUtils.getEntitlements.mockRejectedValue(error);

    expect(await getEntitlementsFactory(undefined, undefined)()).toBeNull();
    if (debug) expect(errorSpy).toHaveBeenCalledWith(error);
    else expect(errorSpy).not.toHaveBeenCalled();
  });
});
