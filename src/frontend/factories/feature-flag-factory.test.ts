import { describe, it, expect, vi, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
vi.mock("../../config/index", () => ({ config: mockConfig }));

import {
  flagDataTypeMap,
  getFlagFactory,
  getBooleanFlagFactory,
  getStringFlagFactory,
  getIntegerFlagFactory,
} from "./feature-flag-factory";

const flags = {
  theme: { t: "s", v: "dark" },
  enabled: { t: "b", v: true },
  disabledFlag: { t: "b", v: false },
  limit: { t: "i", v: 5 },
  nullish: { t: "s", v: null },
  json: { t: "j", v: { a: 1 } },
} as any;

describe("flagDataTypeMap", () => {
  it("maps type codes to names", () => {
    expect(flagDataTypeMap).toEqual({
      s: "string",
      i: "integer",
      b: "boolean",
      j: "json",
    });
  });
});

describe("getFlagFactory", () => {
  const getFlag = getFlagFactory(flags);

  it("returns a found flag with its own type", () => {
    expect(getFlag("theme", "light", "s")).toEqual({
      code: "theme",
      type: "string",
      value: "dark",
      is_default: false,
      defaultValue: "light",
    });
  });

  it("returns falsy flag values rather than the default", () => {
    expect(getFlag("disabledFlag", true, "b").value).toBe(false);
  });

  it("uses the flag type when no type requested", () => {
    expect(getFlag("json", "x", undefined as any).type).toBe("json");
  });

  it("falls back to default when the flag is missing", () => {
    expect(getFlag("missing", 10, "i")).toEqual({
      code: "missing",
      type: "integer",
      value: 10,
      is_default: true,
      defaultValue: 10,
    });
  });

  it("falls back to default when the flag value is null", () => {
    const res = getFlag("nullish", "fallback", "s");
    expect(res.value).toBe("fallback");
    expect(res.is_default).toBe(true);
  });

  it("throws when missing and no default provided", () => {
    expect(() => getFlag("missing", undefined as any, "s")).toThrow(
      "Flag missing was not found, and no default value has been provided",
    );
  });

  it("throws on type mismatch", () => {
    expect(() => getFlag("theme", "x", "b")).toThrow(
      "Flag theme is of type string - requested type boolean",
    );
  });

  it("handles null/undefined featureFlags", () => {
    const res = getFlagFactory(undefined as any)("x", "d", "s");
    expect(res.value).toBe("d");
    expect(res.is_default).toBe(true);
  });
});

describe("typed flag factories", () => {
  afterEach(() => {
    mockConfig.isDebugMode = false;
    vi.restoreAllMocks();
  });

  it("getBooleanFlag returns value or default", () => {
    const fn = getBooleanFlagFactory(flags);
    expect(fn("enabled", false)).toBe(true);
    expect(fn("nope", true)).toBe(true);
  });

  it("getStringFlag returns value or default", () => {
    const fn = getStringFlagFactory(flags);
    expect(fn("theme", "light")).toBe("dark");
    expect(fn("nope", "light")).toBe("light");
  });

  it("getIntegerFlag returns value or default", () => {
    const fn = getIntegerFlagFactory(flags);
    expect(fn("limit", 1)).toBe(5);
    expect(fn("nope", 3)).toBe(3);
  });

  it.each([
    ["boolean", getBooleanFlagFactory, "theme"],
    ["string", getStringFlagFactory, "enabled"],
    ["integer", getIntegerFlagFactory, "theme"],
  ] as const)(
    "%s factory swallows errors silently when debug mode is off",
    (_name, factory, code) => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      expect((factory(flags) as any)(code, undefined)).toBeUndefined();
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["boolean", getBooleanFlagFactory, "theme", "requested type boolean"],
    ["string", getStringFlagFactory, "enabled", "requested type string"],
    ["integer", getIntegerFlagFactory, "theme", "requested type integer"],
  ] as const)(
    "%s factory logs errors in debug mode",
    (_name, factory, code, msg) => {
      mockConfig.isDebugMode = true;
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      expect((factory(flags) as any)(code, "x")).toBeUndefined();
      expect(spy).toHaveBeenCalledTimes(1);
      expect((spy.mock.calls[0][0] as Error).message).toContain(msg);
    },
  );
});
