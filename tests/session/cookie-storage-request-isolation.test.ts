import { describe, it, expect, vi } from "vitest";
import { StorageKeys } from "@kinde/js-utils";

let activeStore: FakeCookieStore;

class FakeCookieStore {
  private store = new Map<string, string>();

  constructor(initial: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(initial)) {
      this.store.set(k, v);
    }
  }

  getAll() {
    return Array.from(this.store.entries()).map(([name, value]) => ({
      name,
      value,
    }));
  }

  get(name: string) {
    const value = this.store.get(name);
    return value !== undefined ? { name, value } : undefined;
  }

  has(name: string) {
    return this.store.has(name);
  }

  set(name: string, value: string, options?: { maxAge?: number }) {
    if (options && typeof options.maxAge === "number" && options.maxAge <= 0) {
      this.store.delete(name);
      return;
    }
    this.store.set(name, value);
  }

  delete(name: string) {
    this.store.delete(name);
  }
}

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => activeStore),
}));

import { CookieStorage } from "../../src/session/sessionManager/cookieManager";

describe("CookieStorage request isolation", () => {
  it("resolves next/headers cookies() per call so reusing an instance never leaks across requests", async () => {
    const sharedStorage = new CookieStorage(undefined, undefined);

    activeStore = new FakeCookieStore({
      [`kinde-${StorageKeys.accessToken}`]: "user-a-token",
    });
    expect(await sharedStorage.getSessionItem(StorageKeys.accessToken)).toBe(
      "user-a-token",
    );

    activeStore = new FakeCookieStore({
      [`kinde-${StorageKeys.accessToken}`]: "user-b-token",
    });
    expect(await sharedStorage.getSessionItem(StorageKeys.accessToken)).toBe(
      "user-b-token",
    );

    activeStore = new FakeCookieStore();
    expect(
      await sharedStorage.getSessionItem(StorageKeys.accessToken),
    ).toBeNull();
  });
});
