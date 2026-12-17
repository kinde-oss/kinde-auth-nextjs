import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockKindeClient = vi.hoisted(() => ({ getClaimValue: vi.fn() }));
const mockSessionManager = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("./kindeServerClient", () => ({ kindeClient: mockKindeClient }));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getRolesFactory } from "./getRoles";

const session = { id: "session" };
const roles = [{ id: "r1", key: "admin", name: "Admin" }];

describe("getRolesFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
    mockSessionManager.mockResolvedValue(session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns roles from the roles claim", async () => {
    mockKindeClient.getClaimValue.mockResolvedValue(roles);
    const req = {} as any;
    const res = {} as any;

    expect(await getRolesFactory(req, res)()).toBe(roles);
    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(mockKindeClient.getClaimValue).toHaveBeenCalledTimes(1);
    expect(mockKindeClient.getClaimValue).toHaveBeenCalledWith(
      session,
      "roles",
    );
  });

  it("falls back to the hasura roles claim", async () => {
    mockKindeClient.getClaimValue.mockImplementation(
      async (_s: unknown, claim: string) =>
        claim === "x-hasura-roles" ? roles : null,
    );

    expect(await getRolesFactory()()).toBe(roles);
    expect(mockKindeClient.getClaimValue).toHaveBeenCalledWith(
      session,
      "x-hasura-roles",
    );
  });

  it.each([false, true])("returns null on error (debug %s)", async (debug) => {
    mockConfig.isDebugMode = debug;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("fail");
    mockKindeClient.getClaimValue.mockRejectedValue(error);

    expect(await getRolesFactory()()).toBeNull();
    if (debug) expect(errorSpy).toHaveBeenCalledWith(error);
    else expect(errorSpy).not.toHaveBeenCalled();
  });
});
