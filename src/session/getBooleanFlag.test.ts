import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
const mockGetFlag = vi.hoisted(() => vi.fn());
const mockGetFlagFactory = vi.hoisted(() => vi.fn(() => mockGetFlag));

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("./getFlag", () => ({ getFlagFactory: mockGetFlagFactory }));

import { getBooleanFlagFactory } from "./getBooleanFlag";

describe("getBooleanFlagFactory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requests the flag with type 'b' and returns its value", async () => {
    mockGetFlag.mockResolvedValue({ value: false });
    const req = {} as any;
    const res = {} as any;

    const result = await getBooleanFlagFactory(req, res)("flag", true);

    expect(mockGetFlagFactory).toHaveBeenCalledWith(req, res);
    expect(mockGetFlag).toHaveBeenCalledWith("flag", true, "b");
    expect(result).toBe(false);
  });

  it("returns null when the flag lookup throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockGetFlag.mockRejectedValue(new Error("no default"));

    expect(await getBooleanFlagFactory()("flag", undefined)).toBeNull();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("logs the error in debug mode", async () => {
    mockConfig.isDebugMode = true;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("no default");
    mockGetFlag.mockRejectedValue(error);

    expect(await getBooleanFlagFactory()("flag", undefined)).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(error);
  });
});
