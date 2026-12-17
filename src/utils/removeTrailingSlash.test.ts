import { describe, it, expect } from "vitest";
import { removeTrailingSlash } from "./removeTrailingSlash";

describe("removeTrailingSlash", () => {
  it.each([undefined, null])("returns undefined for %s", (value) => {
    expect(removeTrailingSlash(value)).toBeUndefined();
  });

  it("removes a single trailing slash", () => {
    expect(removeTrailingSlash("https://app.com/")).toBe("https://app.com");
  });

  it("trims whitespace before checking", () => {
    expect(removeTrailingSlash("  https://app.com/  ")).toBe("https://app.com");
  });

  it("leaves urls without a trailing slash unchanged", () => {
    expect(removeTrailingSlash("https://app.com")).toBe("https://app.com");
  });
});
