import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  apiPath: "/api/auth",
  postLoginRedirectURL: "https://app.example.com/dash",
  issuerURL: "https://issuer.example.com",
  clientID: "cid",
  clientSecret: "secret",
  postLogoutRedirectURL: "https://app.example.com/bye",
  audience: ["aud"],
  cookieDomain: ".example.com",
  clientOptions: {
    redirectURL: "https://app.example.com/api/auth/kinde_callback",
    logoutRedirectURL: "https://app.example.com/bye",
  },
}));

const validateClientSecret = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("@kinde-oss/kinde-typescript-sdk", () => ({ validateClientSecret }));

import { health } from "./health";

describe("health handler", () => {
  beforeEach(() => validateClientSecret.mockReset());

  it("returns the configuration with a valid secret", async () => {
    validateClientSecret.mockReturnValue(true);
    const res = await health();
    expect(res.status).toBe(200);
    expect(validateClientSecret).toHaveBeenCalledWith("secret");
    expect(await res.json()).toEqual({
      apiPath: "/api/auth",
      redirectURL: "https://app.example.com/api/auth/kinde_callback",
      postLoginRedirectURL: "https://app.example.com/dash",
      issuerURL: "https://issuer.example.com",
      clientID: "cid",
      clientSecret: "Set correctly",
      postLogoutRedirectURL: "https://app.example.com/bye",
      audience: ["aud"],
      cookieDomain: ".example.com",
      logoutRedirectURL: "https://app.example.com/bye",
    });
  });

  it("reports an invalid secret without leaking it", async () => {
    validateClientSecret.mockReturnValue(false);
    const body = await (await health()).json();
    expect(body.clientSecret).toBe("Not set correctly");
  });
});
