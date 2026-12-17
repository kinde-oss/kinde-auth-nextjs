import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockKindeClient = vi.hoisted(() => ({
  getPermission: vi.fn(),
  getClaimValue: vi.fn(),
}));
const mockSessionManager = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("./kindeServerClient", () => ({ kindeClient: mockKindeClient }));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getPermissionFactory } from "./getPermission";

const session = { id: "session" };

describe("getPermissionFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
    mockSessionManager.mockResolvedValue(session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns a granted permission without checking hasura claims", async () => {
    const permission = { isGranted: true, orgCode: "org_1" };
    mockKindeClient.getPermission.mockResolvedValue(permission);
    const req = {} as any;
    const res = {} as any;

    const result = await getPermissionFactory(req, res)("read");

    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(mockKindeClient.getPermission).toHaveBeenCalledWith(session, "read");
    expect(mockKindeClient.getClaimValue).not.toHaveBeenCalled();
    expect(result).toBe(permission);
  });

  it("grants the permission when present in hasura permissions", async () => {
    mockKindeClient.getPermission.mockResolvedValue({
      isGranted: false,
      orgCode: "org_1",
    });
    mockKindeClient.getClaimValue.mockResolvedValue(["read", "write"]);

    const result = await getPermissionFactory()("write");

    expect(mockKindeClient.getClaimValue).toHaveBeenCalledWith(
      session,
      "x-hasura-permissions",
    );
    expect(result).toEqual({ isGranted: true, orgCode: "org_1" });
  });

  it("returns the original permission when hasura does not grant it", async () => {
    const permission = { isGranted: false, orgCode: "org_1" };
    mockKindeClient.getPermission.mockResolvedValue(permission);
    mockKindeClient.getClaimValue.mockResolvedValue(["read"]);

    expect(await getPermissionFactory()("delete")).toBe(permission);
  });

  it("returns null when there is no hasura claim (current behaviour)", async () => {
    mockKindeClient.getPermission.mockResolvedValue({
      isGranted: false,
      orgCode: null,
    });
    mockKindeClient.getClaimValue.mockResolvedValue(null);

    expect(await getPermissionFactory()("delete")).toBeNull();
  });

  it.each([false, true])("returns null on error (debug %s)", async (debug) => {
    mockConfig.isDebugMode = debug;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("fail");
    mockKindeClient.getPermission.mockRejectedValue(error);

    expect(await getPermissionFactory()("read")).toBeNull();
    if (debug) expect(errorSpy).toHaveBeenCalledWith(error);
    else expect(errorSpy).not.toHaveBeenCalled();
  });
});
