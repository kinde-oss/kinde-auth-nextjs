import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useSyncState } from "./use-sync-state";

describe("useSyncState", () => {
  it("returns the initial value", () => {
    const { result } = renderHook(() => useSyncState(1));
    expect(result.current[0]()).toBe(1);
  });

  it("makes the new value available synchronously and re-renders", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useSyncState({ n: 0 });
    });
    const before = renders;
    act(() => {
      const [get, set] = result.current;
      set({ n: 5 });
      // value is visible immediately, before React re-renders
      expect(get()).toEqual({ n: 5 });
    });
    expect(renders).toBeGreaterThan(before);
    expect(result.current[0]()).toEqual({ n: 5 });
  });
});
