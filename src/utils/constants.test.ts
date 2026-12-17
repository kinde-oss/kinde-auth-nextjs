import { describe, it, expect, vi, afterEach } from "vitest";

describe("constants", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("exposes cookie constants", async () => {
    const c = await import("./constants");
    expect(c.TWENTY_NINE_DAYS).toBe(29 * 24 * 60 * 60);
    expect(c.MAX_COOKIE_LENGTH).toBe(3000);
    expect(c.COOKIE_LIST).toContain("access_token");
    expect(c.COOKIE_LIST).toContain("refresh_token");
    expect(c.GLOBAL_COOKIE_OPTIONS).toMatchObject({
      sameSite: "lax",
      httpOnly: true,
      path: "/",
    });
  });

  it.each([
    ["production", true],
    ["development", false],
  ])("sets secure based on NODE_ENV=%s", async (env, secure) => {
    vi.stubEnv("NODE_ENV", env);
    vi.resetModules();
    const c = await import("./constants");
    expect(c.GLOBAL_COOKIE_OPTIONS.secure).toBe(secure);
  });
});
