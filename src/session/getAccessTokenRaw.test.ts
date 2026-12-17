import { describe, it, expect, vi } from "vitest";

const mockSessionManager = vi.hoisted(() => vi.fn());
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getAccessTokenRawFactory } from "./getAccessTokenRaw";

describe("getAccessTokenRawFactory", () => {
  it("returns the raw access_token from the session", async () => {
    const getSessionItem = vi.fn().mockResolvedValue("raw.jwt.value");
    mockSessionManager.mockResolvedValue({ getSessionItem });
    const req = {} as any;
    const res = {} as any;

    expect(await getAccessTokenRawFactory(req, res)()).toBe("raw.jwt.value");
    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(getSessionItem).toHaveBeenCalledWith("access_token");
  });
});
