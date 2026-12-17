import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import React from "react";

const ctx = vi.hoisted(() => ({ KindeContext: null as any }));
vi.mock("@kinde-oss/kinde-auth-react", async () => {
  const { createContext } = await import("react");
  ctx.KindeContext = createContext<unknown>(undefined);
  return { KindeContext: ctx.KindeContext };
});

const hooks = vi.hoisted(() => ({
  provided: vi.fn(() => ({ source: "provided" })),
  providerless: vi.fn(() => ({ source: "providerless" })),
}));
vi.mock("./use-provided-kinde-auth", () => ({
  useProvidedKindeAuth: hooks.provided,
}));
vi.mock("./use-providerless-kinde-auth", () => ({
  useProviderlessKindeAuth: hooks.providerless,
}));

import { useKindeBrowserClient } from "./use-kinde-browser-client";

describe("useKindeBrowserClient", () => {
  it("uses the providerless implementation without a KindeContext", () => {
    const { result } = renderHook(() => useKindeBrowserClient());
    expect(result.current).toEqual({ source: "providerless" });
    expect(hooks.provided).not.toHaveBeenCalled();
  });

  it("uses the provided implementation inside a KindeContext", () => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <ctx.KindeContext.Provider value={{}}>
        {children}
      </ctx.KindeContext.Provider>
    );
    const { result } = renderHook(() => useKindeBrowserClient(), { wrapper });
    expect(result.current).toEqual({ source: "provided" });
  });
});
