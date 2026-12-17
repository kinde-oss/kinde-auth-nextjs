import { describe, it, expect, vi, beforeEach } from "vitest";

const mockKindeClient = vi.hoisted(() => ({ getClaimValue: vi.fn() }));
const mockSessionManager = vi.hoisted(() => vi.fn());

vi.mock("./kindeServerClient", () => ({ kindeClient: mockKindeClient }));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getFlagFactory } from "./getFlag";

const session = { id: "session" };

const setFlags = (
  featureFlags: Record<string, unknown> | null,
  hasuraFlags: Record<string, unknown> | null = null,
) => {
  mockKindeClient.getClaimValue.mockImplementation(
    async (_s: unknown, claim: string) =>
      claim === "feature_flags" ? featureFlags : hasuraFlags,
  );
};

describe("getFlagFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSessionManager.mockResolvedValue(session);
  });

  it("returns the flag from the access token", async () => {
    setFlags({ theme: { t: "s", v: "dark" } });
    const req = {} as any;
    const res = {} as any;

    const result = await getFlagFactory(req, res)("theme", "light", "s");

    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(mockKindeClient.getClaimValue).toHaveBeenCalledWith(
      session,
      "feature_flags",
      "access_token",
    );
    expect(mockKindeClient.getClaimValue).toHaveBeenCalledWith(
      session,
      "x-hasura-feature-flags",
      "access_token",
    );
    expect(result).toEqual({
      is_default: false,
      value: "dark",
      code: "theme",
      type: false,
      defaultValue: "light",
    });
  });

  it("merges hasura flags over standard flags", async () => {
    setFlags({ count: { t: "i", v: 1 } }, { count: { t: "i", v: 5 } });
    const result = await getFlagFactory()("count", 0, "i");
    expect(result.value).toBe(5);
  });

  it("returns the default value when the flag is missing", async () => {
    setFlags({});
    const result = await getFlagFactory()("missing", true, "b");
    expect(result).toEqual({
      is_default: true,
      value: true,
      code: "missing",
      type: "boolean",
      defaultValue: true,
    });
  });

  it("uses the flag's own type when the flag has no value", async () => {
    setFlags({ f: { t: "i" } });
    const result = await getFlagFactory()("f", 3, undefined as any);
    expect(result).toMatchObject({
      is_default: true,
      value: 3,
      type: "number",
    });
  });

  it("throws when the flag is missing and there is no default", async () => {
    setFlags({});
    await expect(
      getFlagFactory()("missing", undefined as any, "s"),
    ).rejects.toThrow(
      "Flag missing was not found, and no default value has been provided",
    );
  });

  it("returns the default value when the type does not match", async () => {
    setFlags({ theme: { t: "s", v: "dark" } });
    const result = await getFlagFactory()("theme", false, "b");
    expect(result).toEqual({ value: false });
  });

  it("does not type-check when no flag type is requested", async () => {
    setFlags({ theme: { t: "s", v: "dark" } });
    const result = await getFlagFactory()("theme", "x", undefined as any);
    expect(result.value).toBe("dark");
  });

  it("returns the default value when reading claims fails", async () => {
    mockKindeClient.getClaimValue.mockRejectedValue(new Error("no session"));
    const result = await getFlagFactory()("theme", "light", "s");
    expect(result).toEqual({ value: "light" });
  });
});
