import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockKindeClient = vi.hoisted(() => ({ getClaim: vi.fn() }));
const mockSessionManager = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("./kindeServerClient", () => ({ kindeClient: mockKindeClient }));
vi.mock("./sessionManager", () => ({ sessionManager: mockSessionManager }));

import { getClaimFactory } from "./getClaim";

const session = { id: "session" };

describe("getClaimFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
    mockSessionManager.mockResolvedValue(session);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the claim from the kinde client", async () => {
    mockKindeClient.getClaim.mockResolvedValue({ name: "aud", value: "x" });
    const req = {} as any;
    const res = {} as any;

    const result = await getClaimFactory(req, res)("aud", "id_token");

    expect(mockSessionManager).toHaveBeenCalledWith(req, res);
    expect(mockKindeClient.getClaim).toHaveBeenCalledWith(
      session,
      "aud",
      "id_token",
    );
    expect(result).toEqual({ name: "aud", value: "x" });
  });

  it.each([false, true])("returns null on error (debug %s)", async (debug) => {
    mockConfig.isDebugMode = debug;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("fail");
    mockKindeClient.getClaim.mockRejectedValue(error);

    expect(await getClaimFactory()("aud")).toBeNull();
    if (debug) expect(errorSpy).toHaveBeenCalledWith(error);
    else expect(errorSpy).not.toHaveBeenCalled();
  });
});
