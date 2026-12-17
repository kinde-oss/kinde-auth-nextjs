import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const browserClient = vi.hoisted(() =>
  vi.fn(() => ({ isAuthenticated: true })),
);
vi.mock("./hooks/public/use-kinde-browser-client", () => ({
  useKindeBrowserClient: browserClient,
}));

import { useKindeAuth } from "./useKindeAuth";

describe("useKindeAuth (deprecated)", () => {
  it("delegates to useKindeBrowserClient and warns only once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = renderHook(() => useKindeAuth());
    const second = renderHook(() => useKindeAuth());
    expect(first.result.current).toEqual({ isAuthenticated: true });
    expect(second.result.current).toEqual({ isAuthenticated: true });
    expect(browserClient).toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("useKindeAuth() is deprecated");
    warn.mockRestore();
  });
});
