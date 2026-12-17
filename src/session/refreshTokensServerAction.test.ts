import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRefreshTokens = vi.hoisted(() => vi.fn());
const mockSessionManager = vi.hoisted(() => vi.fn());

vi.mock("../utils/refreshTokens", () => ({ refreshTokens: mockRefreshTokens }));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { refreshTokensServerAction } from "./refreshTokensServerAction";

describe("refreshTokensServerAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes tokens using the app router session", async () => {
    const session = { id: "session" };
    mockSessionManager.mockResolvedValue(session);
    mockRefreshTokens.mockResolvedValue(true);

    await expect(refreshTokensServerAction()).resolves.toBeUndefined();
    expect(mockSessionManager).toHaveBeenCalledWith();
    expect(mockRefreshTokens).toHaveBeenCalledWith(session);
  });

  it("rejects when the refresh does not succeed", async () => {
    mockSessionManager.mockResolvedValue({});
    mockRefreshTokens.mockResolvedValue(false);
    await expect(refreshTokensServerAction()).rejects.toThrow(
      "Failed to refresh tokens",
    );
  });

  it("propagates unexpected errors from the refresh helper", async () => {
    mockSessionManager.mockResolvedValue({});
    mockRefreshTokens.mockRejectedValue(new Error("boom"));
    await expect(refreshTokensServerAction()).rejects.toThrow("boom");
  });
});
