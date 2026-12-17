import { describe, it, expect, vi } from "vitest";

vi.mock("../../config/index", () => ({
  config: { SESSION_PREFIX: "pkce-verifier" },
}));

import { setVerifierCookie } from "./setVerifierCookie";

describe("pageRouter setVerifierCookie", () => {
  it("sets a serialized verifier cookie and returns the state", () => {
    const res = { setHeader: vi.fn() };

    const result = setVerifierCookie("state123", "verifier", res, {
      audience: "api",
    });

    expect(result).toBe("state123");
    expect(res.setHeader).toHaveBeenCalledTimes(1);
    const [name, header] = res.setHeader.mock.calls[0];
    expect(name).toBe("Set-Cookie");
    expect(header).toMatch(/^pkce-verifier-state123=/);
    expect(header).toContain("Max-Age=900");
    const value = decodeURIComponent(header.split(";")[0].split("=")[1]);
    expect(JSON.parse(value)).toEqual({
      code_verifier: "verifier",
      options: { audience: "api" },
    });
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/");
  });
});
