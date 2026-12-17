import { describe, it, expect, vi } from "vitest";

const mockSet = vi.hoisted(() => vi.fn());

vi.mock("../../config/index", () => ({
  config: { SESSION_PREFIX: "pkce-verifier" },
}));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ set: mockSet })),
}));

import { setVerifierCookie } from "./setVerifierCookie";

describe("appRouter setVerifierCookie", () => {
  it("stores the code verifier and options in a short-lived cookie", async () => {
    await setVerifierCookie("state123", "verifier", { audience: "api" });

    expect(mockSet).toHaveBeenCalledTimes(1);
    const arg = mockSet.mock.calls[0][0];
    expect(arg).toMatchObject({
      name: "pkce-verifier-state123",
      maxAge: 900,
    });
    expect(JSON.parse(arg.value)).toEqual({
      code_verifier: "verifier",
      options: { audience: "api" },
    });
    expect(arg).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
  });
});
