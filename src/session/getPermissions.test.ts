import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockKindeClient = vi.hoisted(() => ({
  getPermissions: vi.fn(),
  getClaimValue: vi.fn(),
}));
const mockSessionManager = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("./kindeServerClient", () => ({ kindeClient: mockKindeClient }));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getPermissionsFactory } from "./getPermissions";

const session = { id: "session" };

describe("getPermissionsFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
    mockSessionManager.mockResolvedValue(session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns permissions from the kinde client", async () => {
    const permissions = { permissions: ["read"], orgCode: "org_1" };
    mockKindeClient.getPermissions.mockResolvedValue(permissions);
    const req = {} as any;
    const res = {} as any;

    expect(await getPermissionsFactory(req, res)()).toBe(permissions);
    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(mockKindeClient.getPermissions).toHaveBeenCalledWith(session);
    expect(mockKindeClient.getClaimValue).not.toHaveBeenCalled();
  });

  it("falls back to hasura claims when permissions are missing", async () => {
    mockKindeClient.getPermissions.mockResolvedValue({
      permissions: undefined,
      orgCode: null,
    });
    mockKindeClient.getClaimValue.mockImplementation(
      async (_s: unknown, claim: string) =>
        claim === "x-hasura-permissions" ? ["write"] : "org_h",
    );

    expect(await getPermissionsFactory()()).toEqual({
      permissions: ["write"],
      orgCode: "org_h",
    });
    expect(mockKindeClient.getClaimValue).toHaveBeenCalledWith(
      session,
      "x-hasura-org-code",
    );
  });

  it.each([false, true])("returns null on error (debug %s)", async (debug) => {
    mockConfig.isDebugMode = debug;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("fail");
    mockKindeClient.getPermissions.mockRejectedValue(error);

    expect(await getPermissionsFactory()()).toBeNull();
    if (debug) expect(errorSpy).toHaveBeenCalledWith(error);
    else expect(errorSpy).not.toHaveBeenCalled();
  });
});
