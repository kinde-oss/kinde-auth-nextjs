import { describe, it, expect } from "vitest";
import { generateCallbackUrl } from "./generateCallbackUrl";

describe("generateCallbackUrl", () => {
  it.each([
    ["https://app.com", "api/auth/kinde_callback"],
    ["https://app.com/", "api/auth/kinde_callback"],
    ["https://app.com", "/api/auth/kinde_callback"],
    ["https://app.com/", "/api/auth/kinde_callback"],
  ])("joins %s and %s with a single slash", (base, path) => {
    expect(generateCallbackUrl(base, path)).toBe(
      "https://app.com/api/auth/kinde_callback",
    );
  });
});
