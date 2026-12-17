import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  cookieDomain: undefined as string | undefined,
}));

vi.mock("../../config", () => ({ config: mockConfig }));

import { getStandardCookieOptions } from "./getStandardCookieOptions";
import { GLOBAL_COOKIE_OPTIONS, TWENTY_NINE_DAYS } from "../constants";

describe("getStandardCookieOptions", () => {
  beforeEach(() => {
    mockConfig.cookieDomain = undefined;
  });

  it("returns persistent global options without a domain", () => {
    expect(getStandardCookieOptions()).toEqual({
      maxAge: TWENTY_NINE_DAYS,
      domain: undefined,
      ...GLOBAL_COOKIE_OPTIONS,
    });
  });

  it("includes the configured cookie domain", () => {
    mockConfig.cookieDomain = "example.com";
    expect(getStandardCookieOptions().domain).toBe("example.com");
  });
});
