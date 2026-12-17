import { describe, it, expect, vi } from "vitest";

// store.ts registers the storage at module load; Vitest resets vi.fn call
// history before each test, so capture the registration separately.
const registered = vi.hoisted(() => [] as unknown[]);
const setActiveStorage = vi.hoisted(() =>
  vi.fn((storage: unknown) => {
    registered.push(storage);
  }),
);
vi.mock("@kinde-oss/kinde-auth-react/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  setActiveStorage,
}));

import { MemoryStorage } from "@kinde-oss/kinde-auth-react/utils";
import { clientStorage } from "./store";

describe("store", () => {
  it("creates a memory storage and registers it as the active storage", async () => {
    expect(clientStorage).toBeInstanceOf(MemoryStorage);
    expect(registered).toEqual([clientStorage]);
    expect(registered[0]).toBe(clientStorage);
    await clientStorage.setSessionItem("k" as any, "v");
    expect(await clientStorage.getSessionItem("k" as any)).toBe("v");
  });
});
