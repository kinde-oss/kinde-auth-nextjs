import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockKindeClient = vi.hoisted(() => ({
  getUserOrganizations: vi.fn(),
  getClaimValue: vi.fn(),
}));
const mockSessionManager = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("./kindeServerClient", () => ({ kindeClient: mockKindeClient }));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getUserOrganizationsFactory } from "./getUserOrganizations";

const session = { id: "session" };

const setClaims = (claims: Record<string, unknown>) => {
  mockKindeClient.getClaimValue.mockImplementation(
    async (_s: unknown, claim: string, tokenType: string) => {
      expect(tokenType).toBe("id_token");
      return claims[claim];
    },
  );
};

describe("getUserOrganizationsFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
    mockSessionManager.mockResolvedValue(session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("warns that names are missing when org codes have no name claims", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockKindeClient.getUserOrganizations.mockResolvedValue({
      orgCodes: ["org_1"],
    });
    setClaims({});
    const req = {} as any;
    const res = {} as any;

    const result = await getUserOrganizationsFactory(req, res)();

    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(mockKindeClient.getUserOrganizations).toHaveBeenCalledWith(session);
    expect(result).toEqual({ orgCodes: ["org_1"], orgs: [] });
    expect(warnSpy).toHaveBeenCalledWith(
      "Warning: organizations are not in ID token so names are missing.",
    );
  });

  it("merges standard and hasura organizations", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockKindeClient.getUserOrganizations.mockResolvedValue({
      orgCodes: ["org_1"],
    });
    setClaims({
      organizations: [{ id: "org_1", name: "One" }],
      "x-hasura-organizations": [{ id: "org_2", name: "Two" }],
      "x-hasura-org-codes": ["org_2"],
    });

    const result = await getUserOrganizationsFactory()();

    expect(result).toEqual({
      orgCodes: ["org_1", "org_2"],
      orgs: [
        { code: "org_1", name: "One" },
        { code: "org_2", name: "Two" },
      ],
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("tolerates null org entries", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mockKindeClient.getUserOrganizations.mockResolvedValue({ orgCodes: [] });
    setClaims({ organizations: [null] });

    const result = await getUserOrganizationsFactory()();

    expect(result?.orgs).toEqual([{ code: undefined, name: undefined }]);
  });

  it.each([false, true])("returns null on error (debug %s)", async (debug) => {
    mockConfig.isDebugMode = debug;
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
    const error = new Error("fail");
    mockKindeClient.getUserOrganizations.mockRejectedValue(error);

    expect(await getUserOrganizationsFactory()()).toBeNull();
    if (debug)
      expect(debugSpy).toHaveBeenCalledWith(
        "getUserOrganization error:",
        error,
      );
    else expect(debugSpy).not.toHaveBeenCalled();
  });
});
