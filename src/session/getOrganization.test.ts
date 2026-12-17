import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockGetAccessToken = vi.hoisted(() => vi.fn());
const mockSessionManager = vi.hoisted(() => vi.fn());
const mockJwtDecoder = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("../utils/getAccessToken", () => ({
  getAccessToken: mockGetAccessToken,
}));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));
vi.mock("@kinde/jwt-decoder", () => ({ jwtDecoder: mockJwtDecoder }));

import { getOrganizationFactory } from "./getOrganization";

const tokens: Record<string, unknown> = {
  "id.token": {
    organization_properties: { kp_org_city: { t: "s", v: "Sydney" } },
  },
  "access.token": { org_code: "org_1", org_name: "Acme" },
};

describe("getOrganizationFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
    mockJwtDecoder.mockImplementation((t: string) => tokens[t]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds the organization from the id and access tokens", async () => {
    const getSessionItem = vi.fn().mockResolvedValue("id.token");
    mockSessionManager.mockResolvedValue({ getSessionItem });
    mockGetAccessToken.mockResolvedValue("access.token");
    const req = {} as any;
    const res = {} as any;

    const result = await getOrganizationFactory(req, res)();

    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(getSessionItem).toHaveBeenCalledWith("id_token");
    expect(mockGetAccessToken).toHaveBeenCalledWith(req, res);
    expect(result).toEqual({
      orgCode: "org_1",
      orgName: "Acme",
      properties: { city: "Sydney", kp_org_city: "Sydney" },
    });
  });

  it.each([false, true])(
    "returns null when the id token is missing (debug %s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      mockSessionManager.mockResolvedValue({
        getSessionItem: vi.fn().mockResolvedValue(null),
      });

      expect(await getOrganizationFactory(undefined, undefined)()).toBeNull();
      expect(mockGetAccessToken).not.toHaveBeenCalled();
      if (debug)
        expect(errorSpy).toHaveBeenCalledWith(new Error("ID token is missing"));
      else expect(errorSpy).not.toHaveBeenCalled();
    },
  );
});
