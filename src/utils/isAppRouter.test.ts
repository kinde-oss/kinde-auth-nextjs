import { describe, it, expect } from "vitest";
import { isAppRouter } from "./isAppRouter";

describe("isAppRouter", () => {
  it("is true for Fetch API Request objects", () => {
    expect(isAppRouter(new Request("https://example.com"))).toBe(true);
  });

  it.each([{ cookies: {} }, undefined, null])("is false for %j", (req) => {
    expect(isAppRouter(req)).toBe(false);
  });
});
