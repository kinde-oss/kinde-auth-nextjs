import { describe, expect, it, vi } from "vitest";
import { getFlagFactory } from "../../src/session/getFlag";

vi.mock("../../src/session/sessionManager", () => ({
  sessionManager: vi.fn().mockResolvedValue({}),
}));

vi.mock("../../src/session/kindeServerClient", () => ({
  kindeClient: {
    getClaimValue: async (_session: unknown, claim: string) => {
      if (claim === "feature_flags") {
        return { enabled: { t: "b", v: false } };
      }
      return null;
    },
  },
}));

describe("getFlag", () => {
  const getFlag = getFlagFactory();

  it("returns the flag type for a value from the access token", async () => {
    expect(await getFlag("enabled", true, "b")).toEqual({
      code: "enabled",
      type: "boolean",
      value: false,
      defaultValue: true,
      is_default: false,
    });
  });

  it("returns the requested type when falling back to a default", async () => {
    expect(await getFlag("missing", false, "b")).toEqual({
      code: "missing",
      type: "boolean",
      value: false,
      defaultValue: false,
      is_default: true,
    });
  });
});
