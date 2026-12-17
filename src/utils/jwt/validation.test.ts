import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  jwtValidator: vi.fn(),
  jwtDecoder: vi.fn(),
}));

const mockConfig = vi.hoisted(() => ({
  isDebugMode: false,
  issuerURL: "https://issuer.kinde.com",
}));
vi.mock("../../config", () => ({ config: mockConfig }));
vi.mock("@kinde/jwt-validator", () => ({ validateToken: mocks.jwtValidator }));
vi.mock("@kinde/jwt-decoder", () => ({ jwtDecoder: mocks.jwtDecoder }));

import { isTokenExpired, validateToken } from "./validation";

const nowSeconds = () => Math.floor(Date.now() / 1000);

describe("isTokenExpired", () => {
  beforeEach(() => vi.resetAllMocks());

  it("is false for a token that expires in the future", () => {
    mocks.jwtDecoder.mockReturnValue({ exp: nowSeconds() + 3600 });
    expect(isTokenExpired("t")).toBe(false);
  });

  it("is true for a token that has already expired", () => {
    mocks.jwtDecoder.mockReturnValue({ exp: nowSeconds() - 1 });
    expect(isTokenExpired("t")).toBe(true);
  });

  it("treats tokens expiring within the threshold as expired", () => {
    mocks.jwtDecoder.mockReturnValue({ exp: nowSeconds() + 10 });
    expect(isTokenExpired("t", 20)).toBe(true);
    expect(isTokenExpired("t", 5)).toBe(false);
  });

  it("is true when exp is missing", () => {
    mocks.jwtDecoder.mockReturnValue({});
    expect(isTokenExpired("t")).toBe(true);
  });

  it("is true when the token cannot be decoded", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.jwtDecoder.mockImplementation(() => {
      throw new Error("bad");
    });
    expect(isTokenExpired("t")).toBe(true);
  });
});

describe("validateToken", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each([undefined, "", 123])(
    "rejects a missing or non-string token (%s)",
    async (token) => {
      expect(await validateToken({ token: token as any })).toBe(false);
      expect(mocks.jwtValidator).not.toHaveBeenCalled();
    },
  );

  it("rejects a token that fails signature validation", async () => {
    mocks.jwtValidator.mockResolvedValue({ valid: false });
    expect(await validateToken({ token: "t" })).toBe(false);
  });

  it("validates against the configured issuer domain", async () => {
    mocks.jwtValidator.mockResolvedValue({ valid: true });
    mocks.jwtDecoder.mockReturnValue({ iss: "https://issuer.kinde.com" });

    expect(await validateToken({ token: "t" })).toBe(true);
    expect(mocks.jwtValidator).toHaveBeenCalledWith({
      token: "t",
      domain: "https://issuer.kinde.com",
    });
  });

  it("rejects a valid token from a different issuer", async () => {
    mocks.jwtValidator.mockResolvedValue({ valid: true });
    mocks.jwtDecoder.mockReturnValue({ iss: "https://evil.example.com" });

    expect(await validateToken({ token: "t" })).toBe(false);
  });
});

describe("validateToken in debug mode", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockConfig.isDebugMode = true;
  });
  afterEach(() => {
    mockConfig.isDebugMode = false;
  });

  it("logs each rejection reason and the remaining lifetime", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await validateToken({ token: "" });
    mocks.jwtValidator.mockResolvedValue({ valid: false });
    await validateToken({ token: "t" });
    mocks.jwtValidator.mockResolvedValue({ valid: true });
    mocks.jwtDecoder.mockReturnValue({
      iss: "https://evil.example.com",
      exp: nowSeconds() + 60,
    });
    await validateToken({ token: "t" });

    expect(error).toHaveBeenCalledWith(
      "validateToken: invalid token or token is missing",
    );
    expect(error).toHaveBeenCalledWith("validateToken: invalid token");
    expect(error).toHaveBeenCalledWith("validateToken: invalid issuer");
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("validateToken: token is valid"),
    );
  });
});
