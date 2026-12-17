import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockGetAccessToken = vi.hoisted(() => vi.fn());
const mockGetIdToken = vi.hoisted(() => vi.fn());
const mockJwtDecoder = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("../utils/getAccessToken", () => ({
  getAccessToken: mockGetAccessToken,
}));
vi.mock("../utils/getIdToken", () => ({ getIdToken: mockGetIdToken }));
vi.mock("@kinde/jwt-decoder", () => ({ jwtDecoder: mockJwtDecoder }));

import { getUserFactory } from "./getUser";

const tokens: Record<string, unknown> = {
  "id.token": {
    sub: "kp_1",
    given_name: "Jane",
    family_name: "Doe",
    email: "jane@example.com",
    picture: "https://img",
  },
  "access.token": {},
};

describe("getUserFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
    mockJwtDecoder.mockImplementation((t: string) => tokens[t]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the user built from both tokens", async () => {
    mockGetIdToken.mockResolvedValue("id.token");
    mockGetAccessToken.mockResolvedValue("access.token");
    const req = {} as any;
    const res = {} as any;

    const user = await getUserFactory(req, res)();

    expect(mockGetIdToken).toHaveBeenCalledWith(req, res);
    expect(mockGetAccessToken).toHaveBeenCalledWith(req, res);
    expect(user).toMatchObject({
      id: "kp_1",
      given_name: "Jane",
      family_name: "Doe",
      email: "jane@example.com",
      picture: "https://img",
    });
  });

  it("returns null when the id token is missing", async () => {
    mockGetIdToken.mockResolvedValue(null);
    expect(await getUserFactory(undefined as any, undefined as any)()).toBe(
      null,
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("returns null when the access token is missing", async () => {
    mockGetIdToken.mockResolvedValue("id.token");
    mockGetAccessToken.mockResolvedValue(null);
    expect(await getUserFactory(undefined as any, undefined as any)()).toBe(
      null,
    );
  });

  it.each([false, true])("returns null on error (debug %s)", async (debug) => {
    mockConfig.isDebugMode = debug;
    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
    const error = new Error("bad token");
    mockGetIdToken.mockResolvedValue("id.token");
    mockJwtDecoder.mockImplementation(() => {
      throw error;
    });

    expect(await getUserFactory(undefined as any, undefined as any)()).toBe(
      null,
    );
    if (debug) expect(debugSpy).toHaveBeenCalledWith("getUser", error);
    else expect(debugSpy).not.toHaveBeenCalled();
  });
});
