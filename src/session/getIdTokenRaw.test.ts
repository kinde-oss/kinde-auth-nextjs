import { describe, it, expect, vi } from "vitest";

const mockSessionManager = vi.hoisted(() => vi.fn());
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getIdTokenRawFactory } from "./getIdTokenRaw";

describe("getIdTokenRawFactory", () => {
  it("returns the raw id_token from the session", async () => {
    const getSessionItem = vi.fn().mockResolvedValue("raw.jwt.value");
    mockSessionManager.mockResolvedValue({ getSessionItem });
    const req = {} as any;
    const res = {} as any;

    expect(await getIdTokenRawFactory(req, res)()).toBe("raw.jwt.value");
    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(getSessionItem).toHaveBeenCalledWith("id_token");
  });
});
