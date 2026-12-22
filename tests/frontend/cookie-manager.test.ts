import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { CookieStorage } from "../../src/session/sessionManager/index.ts";
import { MAX_COOKIE_LENGTH, COOKIE_LIST } from "../../src/utils/constants";
import { StorageKeys } from "@kinde/js-utils";
import { config } from "../../src/config/index";

enum ExtraKeys {
  stateBackup = "stateBackup",
}

type StoredCookie = {
  name: string;
  value: string;
  domain?: string;
  path: string;
};

class FakeCookieStore {
  private store = new Map<string, StoredCookie>();

  private scopeKey(name: string, domain: string | undefined, path: string) {
    return `${name}\0${domain ?? ""}\0${path}`;
  }

  private cookiesNamed(name: string): StoredCookie[] {
    return Array.from(this.store.values()).filter(
      (cookie) => cookie.name === name,
    );
  }

  getAll() {
    return Array.from(this.store.values()).map(({ name, value }) => ({
      name,
      value,
    }));
  }

  get(name: string) {
    const cookie = this.cookiesNamed(name).find((entry) => entry.value);
    return cookie ? { name: cookie.name, value: cookie.value } : undefined;
  }

  has(name: string) {
    return this.cookiesNamed(name).length > 0;
  }

  cookieScopes(name: string): { domain?: string; path: string }[] {
    return this.cookiesNamed(name).map(({ domain, path }) => ({
      domain,
      path,
    }));
  }

  set(
    name: string,
    value: string,
    options?: { maxAge?: number; domain?: string; path?: string },
  ) {
    const path = options?.path ?? "/";
    const domain = options?.domain || undefined;
    const key = this.scopeKey(name, domain, path);
    if (options && typeof options.maxAge === "number" && options.maxAge <= 0) {
      this.store.delete(key);
      return;
    }
    this.store.set(key, { name, value, domain, path });
  }

  delete(name: string) {
    this.store.delete(this.scopeKey(name, undefined, "/"));
  }
}

describe("CookieStorage", () => {
  let storage: CookieStorage<ExtraKeys>;
  let fake: FakeCookieStore;

  beforeEach(() => {
    fake = new FakeCookieStore();
    storage = new CookieStorage<ExtraKeys>(undefined as any, undefined as any, {
      persistent: true,
    });
    // inject our fake cookie store (bypass lazy initialization for testing)
    // @ts-ignore accessing private field
    storage._cookieStore = fake as any;
  });

  it("sets and gets a short string value", async () => {
    const value = "abc123";
    await storage.setSessionItem(StorageKeys.accessToken, value);

    const result = await storage.getSessionItem(StorageKeys.accessToken);
    expect(result).toBe(value);

    // chunking: first chunk has no index suffix, but has prefix
    const names = fake.getAll().map((c) => c.name);
    expect(names).toContain(`kinde-${StorageKeys.accessToken}`);
  });

  it("returns null when key is not present", async () => {
    const result = await storage.getSessionItem(StorageKeys.idToken);
    expect(result).toBeNull();
  });

  it("splits and reassembles long string values across multiple cookies", async () => {
    const longValue = "x".repeat(MAX_COOKIE_LENGTH * 2 + 137); // 3 chunks
    await storage.setSessionItem(StorageKeys.accessToken, longValue);

    const names = fake
      .getAll()
      .map((c) => c.name)
      .filter((n) => n.startsWith(`kinde-${StorageKeys.accessToken}`));
    expect(names.sort()).toEqual([
      `kinde-${StorageKeys.accessToken}`,
      `kinde-${StorageKeys.accessToken}.chunk.1`,
      `kinde-${StorageKeys.accessToken}.chunk.2`,
    ]);

    const reassembled = await storage.getSessionItem(StorageKeys.accessToken);
    expect(String(reassembled).length).toBe(longValue.length);
    expect(reassembled).toBe(longValue);
  });

  it("preserves line terminators across write and read", async () => {
    const value = "line1\nline2\rline3\u2028line4\u2029line5";
    await storage.setSessionItem(StorageKeys.state, value);
    expect(await storage.getSessionItem(StorageKeys.state)).toBe(value);
  });

  it("does not split surrogate pairs across cookie chunks", async () => {
    const value = "a".repeat(MAX_COOKIE_LENGTH - 1) + "😀";
    await storage.setSessionItem(StorageKeys.accessToken, value);

    const chunks = fake
      .getAll()
      .filter((c) => c.name.startsWith(`kinde-${StorageKeys.accessToken}`));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(() => encodeURIComponent(chunk.value)).not.toThrow();
    }
    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe(value);
  });

  it("sizes chunks by percent-encoded byte length within 4096 bytes", async () => {
    const accented = "é".repeat(1000);
    await storage.setSessionItem(StorageKeys.accessToken, accented);

    const chunks = fake
      .getAll()
      .filter((c) => c.name.startsWith(`kinde-${StorageKeys.accessToken}`));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(
        chunk.name.length + encodeURIComponent(chunk.value).length,
      ).toBeLessThanOrEqual(4096);
    }
    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe(
      accented,
    );
  });

  it("preserves existing session value if chunk preparation throws", async () => {
    await storage.setSessionItem(StorageKeys.state, "keep-me");
    await expect(
      storage.setSessionItem(StorageKeys.state, "\uD800"),
    ).rejects.toThrow(URIError);
    expect(await storage.getSessionItem(StorageKeys.state)).toBe("keep-me");
  });

  it("rechecks chunk budget after starting a new chunk and preserves existing value", async () => {
    const longKey = "x".repeat(4089);
    const customStorage = new CookieStorage<string>(undefined, undefined, {
      persistent: true,
    });
    (customStorage as any)._cookieStore = fake;
    await customStorage.setSessionItem(longKey, "a");
    await expect(
      customStorage.setSessionItem(longKey, "aa"),
    ).rejects.toThrow(RangeError);
    expect(await customStorage.getSessionItem(longKey)).toBe("a");
  });

  it("returns null when a trailing chunk is missing", async () => {
    const longValue = "a".repeat(6500);
    await storage.setSessionItem(StorageKeys.accessToken, longValue);
    fake.delete(`kinde-${StorageKeys.accessToken}.chunk.2`);
    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBeNull();
  });

  it("returns null when chunks come from different generations", async () => {
    await storage.setSessionItem(StorageKeys.accessToken, "a".repeat(6500));
    const chunk1FromFirstWrite = fake.get(
      `kinde-${StorageKeys.accessToken}.chunk.1`,
    )!.value;

    await storage.setSessionItem(StorageKeys.accessToken, "b".repeat(6500));
    fake.set(`kinde-${StorageKeys.accessToken}.chunk.1`, chunk1FromFirstWrite);

    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBeNull();
  });

  it("ignores leftover continuation cookies after a shorter replacement", async () => {
    await storage.setSessionItem(StorageKeys.accessToken, "a".repeat(6500));
    const staleChunk1 = fake.get(
      `kinde-${StorageKeys.accessToken}.chunk.1`,
    )!.value;

    // Simulate a concurrent shorter write overwriting only the base cookie
    fake.set(`kinde-${StorageKeys.accessToken}`, "short-token");
    fake.set(`kinde-${StorageKeys.accessToken}.chunk.1`, staleChunk1);

    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe(
      "short-token",
    );
  });

  it("round-trips values that start with the chunk header prefix", async () => {
    const value = "kinde:v1:literal-value";
    await storage.setSessionItem(StorageKeys.state, value);
    expect(await storage.getSessionItem(StorageKeys.state)).toBe(value);
  });

  it("parses non-string primitives via destr", async () => {
    await storage.setSessionItem(StorageKeys.state, "42");
    const gotNumber = await storage.getSessionItem(StorageKeys.state);
    expect(gotNumber).toBe(42);

    await storage.setSessionItem(StorageKeys.nonce, "true");
    const gotBool = await storage.getSessionItem(StorageKeys.nonce);
    expect(gotBool).toBe(true);
  });

  it("removes all cookie chunks for a key", async () => {
    const longValue = "y".repeat(MAX_COOKIE_LENGTH + 10); // 2 chunks
    await storage.setSessionItem(StorageKeys.idToken, longValue);

    await storage.removeSessionItem(StorageKeys.idToken);

    const result = await storage.getSessionItem(StorageKeys.idToken);
    expect(result).toBeNull();
  });

  it("updating state preserves an independent stateBackup key", async () => {
    const longValue = "s".repeat(MAX_COOKIE_LENGTH + 10);
    const backupValue = "b".repeat(MAX_COOKIE_LENGTH + 10);
    await storage.setSessionItem(StorageKeys.state, longValue);
    await storage.setSessionItem(ExtraKeys.stateBackup, backupValue);

    await storage.setSessionItem(StorageKeys.state, "short");

    const names = fake.getAll().map((cookie) => cookie.name);
    expect(names).toContain("kinde-state");
    expect(names).not.toContain("kinde-state.chunk.1");
    expect(names).toContain("kinde-stateBackup");
    expect(names).toContain("kinde-stateBackup.chunk.1");
    expect(await storage.getSessionItem(StorageKeys.state)).toBe("short");
    expect(await storage.getSessionItem(ExtraKeys.stateBackup)).toBe(
      backupValue,
    );
  });

  it("removing state preserves an independent stateBackup key", async () => {
    const longValue = "s".repeat(MAX_COOKIE_LENGTH + 10);
    const backupValue = "b".repeat(MAX_COOKIE_LENGTH + 10);
    await storage.setSessionItem(StorageKeys.state, longValue);
    await storage.setSessionItem(ExtraKeys.stateBackup, backupValue);

    await storage.removeSessionItem(StorageKeys.state);

    const names = fake.getAll().map((cookie) => cookie.name);
    expect(names).not.toContain("kinde-state");
    expect(names).not.toContain("kinde-state.chunk.1");
    expect(names).toContain("kinde-stateBackup");
    expect(names).toContain("kinde-stateBackup.chunk.1");
    expect(await storage.getSessionItem(StorageKeys.state)).toBeNull();
    expect(await storage.getSessionItem(ExtraKeys.stateBackup)).toBe(
      backupValue,
    );
  });

  it("chunked key 'x' does not collide with independent key 'x1'", async () => {
    const customStorage = new CookieStorage<"x" | "x1">(undefined, undefined, {
      persistent: true,
    });
    // @ts-ignore accessing private field
    customStorage._cookieStore = fake;

    const longX = "x".repeat(MAX_COOKIE_LENGTH + 25);
    await customStorage.setSessionItem("x", longX);
    await customStorage.setSessionItem("x1", "independent-x1");

    const names = fake.getAll().map((cookie) => cookie.name);
    expect(names).toContain("kinde-x");
    expect(names).toContain("kinde-x.chunk.1");
    expect(names).toContain("kinde-x1");
    expect(await customStorage.getSessionItem("x")).toBe(longX);
    expect(await customStorage.getSessionItem("x1")).toBe("independent-x1");

    await customStorage.removeSessionItem("x");
    expect(await customStorage.getSessionItem("x")).toBeNull();
    expect(await customStorage.getSessionItem("x1")).toBe("independent-x1");
  });

  it("chunked key 'x' does not collide with custom key 'x.chunk.1'", async () => {
    const customStorage = new CookieStorage<"x" | "x.chunk.1">(
      undefined,
      undefined,
      { persistent: true },
    );
    // @ts-ignore accessing private field
    customStorage._cookieStore = fake;

    const longX = "x".repeat(MAX_COOKIE_LENGTH + 25);
    await customStorage.setSessionItem("x", longX);
    await customStorage.setSessionItem("x.chunk.1", "independent-chunk-key");

    expect(await customStorage.getSessionItem("x")).toBe(longX);
    expect(await customStorage.getSessionItem("x.chunk.1")).toBe(
      "independent-chunk-key",
    );

    await customStorage.removeSessionItem("x");
    expect(await customStorage.getSessionItem("x")).toBeNull();
    expect(await customStorage.getSessionItem("x.chunk.1")).toBe(
      "independent-chunk-key",
    );
  });

  it("destroySession clears kinde-prefixed session cookies", async () => {
    await storage.setSessionItem(StorageKeys.accessToken, "token");
    await storage.setSessionItem(StorageKeys.idToken, "id");
    fake.set("unrelated", "x");
    await storage.destroySession();

    const remaining = fake.getAll().map((c) => c.name);
    expect(remaining.find((n) => n.startsWith("kinde-"))).toBeUndefined();
    expect(remaining).toContain("unrelated");
  });

  it("destroySession clears legacy unprefixed auth cookies", async () => {
    for (const prefix of COOKIE_LIST) {
      fake.set(prefix, "1");
      fake.set(`${prefix}1`, "2");
    }
    fake.set("unrelated", "x");
    await storage.destroySession();

    const remaining = fake.getAll().map((c) => c.name);
    for (const prefix of COOKIE_LIST) {
      expect(remaining.find((n) => n.startsWith(prefix))).toBeUndefined();
    }
    expect(remaining).toContain("unrelated");
  });

  it("destroySession preserves unrelated cookies sharing a legacy prefix", async () => {
    fake.set("user", "legacy-user");
    fake.set("user1", "legacy-user-chunk");
    fake.set("user_preferences", "dark");
    fake.set("user_id", "123");

    await storage.destroySession();

    const remaining = fake.getAll().map((c) => c.name);
    expect(remaining).not.toContain("user");
    expect(remaining).not.toContain("user1");
    expect(remaining).toContain("user_preferences");
    expect(remaining).toContain("user_id");
  });

  it("creates session cookies when persistent is false", async () => {
    const sessionStorage = new CookieStorage<any>(
      undefined as any,
      undefined as any,
      { persistent: false },
    );
    // @ts-ignore accessing private field
    sessionStorage._cookieStore = fake as any;

    await sessionStorage.setSessionItem(StorageKeys.state, "test");

    const cookie = fake.get(`kinde-${StorageKeys.state}`);
    expect(cookie).toBeDefined();
  });

  it("stores and retrieves objects correctly", async () => {
    const obj = { foo: "bar", nested: { value: 42 } };
    await storage.setSessionItem(StorageKeys.state, obj);

    const result = await storage.getSessionItem(StorageKeys.state);
    expect(result).toEqual(obj);
  });

  it("handles undefined values by not setting cookies", async () => {
    await storage.setSessionItem(StorageKeys.nonce, undefined);

    const result = await storage.getSessionItem(StorageKeys.nonce);
    expect(result).toBeNull();

    const cookies = fake.getAll().map((c) => c.name);
    expect(
      cookies.find((n) => n.startsWith(`kinde-${StorageKeys.nonce}`)),
    ).toBeUndefined();
  });

  it("handles number and boolean values correctly", async () => {
    await storage.setSessionItem(StorageKeys.state, 123);
    const num = await storage.getSessionItem(StorageKeys.state);
    expect(num).toBe(123);

    await storage.setSessionItem(StorageKeys.nonce, false);
    const bool = await storage.getSessionItem(StorageKeys.nonce);
    expect(bool).toBe(false);
  });

  it("prepends keyPrefix to all cookie names", async () => {
    await storage.setSessionItem(StorageKeys.accessToken, "token123");
    await storage.setSessionItem(StorageKeys.idToken, "id456");

    const allCookies = fake.getAll();
    const cookieNames = allCookies.map((c) => c.name);

    // All cookies should have the "kinde-" prefix
    expect(cookieNames).toContain("kinde-accessToken");
    expect(cookieNames).toContain("kinde-idToken");

    // Should NOT have unprefixed cookies
    expect(cookieNames).not.toContain("accessToken");
    expect(cookieNames).not.toContain("idToken");
  });

  it("notifies subscribed listeners after set, remove, and destroy", async () => {
    let notifications = 0;
    const unsubscribe = storage.subscribe(() => {
      notifications++;
    });

    await storage.setSessionItem(StorageKeys.state, "v1");
    await storage.removeSessionItem(StorageKeys.state);
    await storage.destroySession();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(notifications).toBeGreaterThan(0);
    unsubscribe();
  });

  it("returns null in the same request when cookie store retains expired empty entries", async () => {
    const entries = new Map<string, string>();
    const retainingStore = {
      getAll: () =>
        Array.from(entries.entries()).map(([name, value]) => ({ name, value })),
      get: (name: string) =>
        entries.has(name) ? { name, value: entries.get(name)! } : undefined,
      has: (name: string) => entries.has(name),
      set: (name: string, value: string) => {
        entries.set(name, value);
      },
      delete: (name: string) => {
        entries.delete(name);
      },
    };

    const reqStorage = new CookieStorage(undefined, undefined, {
      persistent: true,
    });
    // @ts-ignore accessing private field
    reqStorage._cookieStore = retainingStore;

    await reqStorage.setSessionItem(StorageKeys.state, "active");
    expect(await reqStorage.getSessionItem(StorageKeys.state)).toBe("active");

    await reqStorage.removeSessionItem(StorageKeys.state);
    expect(await reqStorage.getSessionItem(StorageKeys.state)).toBeNull();

    await reqStorage.setSessionItem(StorageKeys.state, "active-again");
    await reqStorage.destroySession();
    expect(await reqStorage.getSessionItem(StorageKeys.state)).toBeNull();
  });

  it("setItems validates all items before mutating and notifies listeners once", async () => {
    await storage.setSessionItem(StorageKeys.accessToken, "old-access");
    await storage.setSessionItem(StorageKeys.idToken, "old-id");

    let notifications = 0;
    const unsubscribe = storage.subscribe(() => {
      notifications++;
    });

    await expect(
      storage.setItems({
        [StorageKeys.accessToken]: "new-access",
        [StorageKeys.idToken]: "\uD800",
      }),
    ).rejects.toThrow(URIError);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(notifications).toBe(0);
    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe(
      "old-access",
    );
    expect(await storage.getSessionItem(StorageKeys.idToken)).toBe("old-id");

    await storage.setItems({
      [StorageKeys.accessToken]: "new-access",
      [StorageKeys.idToken]: "new-id",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(notifications).toBe(1);
    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe(
      "new-access",
    );
    expect(await storage.getSessionItem(StorageKeys.idToken)).toBe("new-id");

    await storage.removeItems(StorageKeys.accessToken, StorageKeys.idToken);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(notifications).toBe(2);
    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBeNull();
    expect(await storage.getSessionItem(StorageKeys.idToken)).toBeNull();

    unsubscribe();
  });

  it("setItems rolls back earlier writes when the cookie store throws mid-batch", async () => {
    await storage.setSessionItem(StorageKeys.accessToken, "orig-access");
    await storage.setSessionItem(StorageKeys.idToken, "orig-id");

    let failNextIdTokenWrite = true;
    const originalSet = fake.set.bind(fake);
    fake.set = (name: string, value: string, options?: any) => {
      if (
        failNextIdTokenWrite &&
        name === `kinde-${StorageKeys.idToken}` &&
        value === "next-id"
      ) {
        failNextIdTokenWrite = false;
        throw new Error("cookie write failed");
      }
      return originalSet(name, value, options);
    };

    await expect(
      storage.setItems({
        [StorageKeys.accessToken]: "next-access",
        [StorageKeys.idToken]: "next-id",
      }),
    ).rejects.toThrow("cookie write failed");

    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe(
      "orig-access",
    );
    expect(await storage.getSessionItem(StorageKeys.idToken)).toBe("orig-id");
  });

  it("removeItems rolls back earlier expirations when the cookie store throws mid-batch", async () => {
    await storage.setSessionItem(StorageKeys.accessToken, "keep-access");
    await storage.setSessionItem(StorageKeys.idToken, "keep-id");

    let failNextIdTokenExpire = true;
    const originalSet = fake.set.bind(fake);
    fake.set = (name: string, value: string, options?: any) => {
      if (
        failNextIdTokenExpire &&
        name === `kinde-${StorageKeys.idToken}` &&
        value === ""
      ) {
        failNextIdTokenExpire = false;
        throw new Error("cookie expire failed");
      }
      return originalSet(name, value, options);
    };

    await expect(
      storage.removeItems(StorageKeys.accessToken, StorageKeys.idToken),
    ).rejects.toThrow("cookie expire failed");

    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe(
      "keep-access",
    );
    expect(await storage.getSessionItem(StorageKeys.idToken)).toBe("keep-id");
  });
});

describe("CookieStorage middleware jar", () => {
  function createMiddlewareStorage() {
    const reqStore = new FakeCookieStore();
    const respStore = new FakeCookieStore();
    const storage = new CookieStorage<ExtraKeys>(
      { cookies: reqStore } as any,
      { cookies: respStore } as any,
    );
    return { storage, reqStore, respStore };
  }

  it("reads values written earlier in the same middleware request", async () => {
    const { storage, reqStore, respStore } = createMiddlewareStorage();
    const longValue = "x".repeat(MAX_COOKIE_LENGTH + 10);

    await storage.setSessionItem(StorageKeys.accessToken, longValue);
    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe(
      longValue,
    );

    await storage.setSessionItem(StorageKeys.accessToken, "short");
    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBe("short");

    const reqNames = reqStore
      .getAll()
      .map((cookie) => cookie.name)
      .filter((name) => name.startsWith("kinde-"));
    const respNames = respStore
      .getAll()
      .map((cookie) => cookie.name)
      .filter((name) => name.startsWith("kinde-"));
    expect(reqNames).toEqual([`kinde-${StorageKeys.accessToken}`]);
    expect(respNames).toEqual([`kinde-${StorageKeys.accessToken}`]);
  });

  it("destroySession clears cookies written during the request", async () => {
    const { storage, reqStore, respStore } = createMiddlewareStorage();
    reqStore.set("unrelated", "x");
    respStore.set("unrelated", "x");

    await storage.setSessionItem(StorageKeys.accessToken, "token");
    await storage.setSessionItem(StorageKeys.idToken, "id");
    await storage.destroySession();

    expect(await storage.getSessionItem(StorageKeys.accessToken)).toBeNull();
    expect(await storage.getSessionItem(StorageKeys.idToken)).toBeNull();
    for (const store of [reqStore, respStore]) {
      const remaining = store.getAll().map((cookie) => cookie.name);
      expect(
        remaining.find((name) => name.startsWith("kinde-")),
      ).toBeUndefined();
      expect(remaining).toContain("unrelated");
    }
  });

  it("removeSessionItem drops the key from later reads", async () => {
    const { storage } = createMiddlewareStorage();
    await storage.setSessionItem(StorageKeys.idToken, "id");
    await storage.removeSessionItem(StorageKeys.idToken);
    expect(await storage.getSessionItem(StorageKeys.idToken)).toBeNull();
  });

  it("updating state preserves an independent stateBackup key", async () => {
    const { storage, reqStore, respStore } = createMiddlewareStorage();
    const longValue = "s".repeat(MAX_COOKIE_LENGTH + 10);
    const backupValue = "b".repeat(MAX_COOKIE_LENGTH + 10);
    await storage.setSessionItem(StorageKeys.state, longValue);
    await storage.setSessionItem(ExtraKeys.stateBackup, backupValue);

    await storage.setSessionItem(StorageKeys.state, "short");

    for (const store of [reqStore, respStore]) {
      const names = store.getAll().map((cookie) => cookie.name);
      expect(names).toContain("kinde-state");
      expect(names).not.toContain("kinde-state.chunk.1");
      expect(names).toContain("kinde-stateBackup");
      expect(names).toContain("kinde-stateBackup.chunk.1");
    }
    expect(await storage.getSessionItem(StorageKeys.state)).toBe("short");
    expect(await storage.getSessionItem(ExtraKeys.stateBackup)).toBe(
      backupValue,
    );
  });

  it("removing state preserves an independent stateBackup key", async () => {
    const { storage, reqStore, respStore } = createMiddlewareStorage();
    const longValue = "s".repeat(MAX_COOKIE_LENGTH + 10);
    const backupValue = "b".repeat(MAX_COOKIE_LENGTH + 10);
    await storage.setSessionItem(StorageKeys.state, longValue);
    await storage.setSessionItem(ExtraKeys.stateBackup, backupValue);

    await storage.removeSessionItem(StorageKeys.state);

    for (const store of [reqStore, respStore]) {
      const names = store.getAll().map((cookie) => cookie.name);
      expect(names).not.toContain("kinde-state");
      expect(names).not.toContain("kinde-state.chunk.1");
      expect(names).toContain("kinde-stateBackup");
      expect(names).toContain("kinde-stateBackup.chunk.1");
    }
    expect(await storage.getSessionItem(StorageKeys.state)).toBeNull();
    expect(await storage.getSessionItem(ExtraKeys.stateBackup)).toBe(
      backupValue,
    );
  });
});

const PARENT_DOMAIN = ".example.com";

function expectParentDomain(store: FakeCookieStore, name: string) {
  expect(store.cookieScopes(name)).toEqual([
    { domain: PARENT_DOMAIN, path: "/" },
  ]);
}

describe("CookieStorage domain-scoped cookies", () => {
  let previousDomain: string;

  beforeEach(() => {
    previousDomain = config.cookieDomain;
    config.cookieDomain = PARENT_DOMAIN;
  });

  afterEach(() => {
    config.cookieDomain = previousDomain;
  });

  function createStorage() {
    const store = new FakeCookieStore();
    const storage = new CookieStorage<ExtraKeys>(
      undefined as any,
      undefined as any,
      { persistent: true },
    );
    // @ts-ignore accessing private field
    storage._cookieStore = store as any;
    return { storage, store };
  }

  function createMiddlewareStorage() {
    const reqStore = new FakeCookieStore();
    const respStore = new FakeCookieStore();
    const storage = new CookieStorage<ExtraKeys>(
      { cookies: reqStore } as any,
      { cookies: respStore } as any,
    );
    return { storage, reqStore, respStore };
  }

  it("name-only delete leaves a domain-scoped cookie in place", () => {
    const store = new FakeCookieStore();
    store.set("kinde-state", "kept", {
      domain: PARENT_DOMAIN,
      path: "/",
    });
    store.set("kinde-state.chunk.1", "tail", {
      domain: PARENT_DOMAIN,
      path: "/",
    });

    store.delete("kinde-state");
    store.delete("kinde-state.chunk.1");

    expect(store.get("kinde-state")?.value).toBe("kept");
    expect(store.get("kinde-state.chunk.1")?.value).toBe("tail");

    store.set("kinde-state.chunk.1", "", {
      maxAge: 0,
      domain: PARENT_DOMAIN,
      path: "/",
    });
    expect(store.has("kinde-state.chunk.1")).toBe(false);
    expectParentDomain(store, "kinde-state");
  });

  it("replacing a long value expires domain-scoped trailing chunks", async () => {
    const { storage, store } = createStorage();
    const longValue = "s".repeat(MAX_COOKIE_LENGTH + 10);
    const backupValue = "b".repeat(MAX_COOKIE_LENGTH + 10);
    await storage.setSessionItem(StorageKeys.state, longValue);
    await storage.setSessionItem(ExtraKeys.stateBackup, backupValue);

    await storage.setSessionItem(StorageKeys.state, "short");

    const names = store.getAll().map((cookie) => cookie.name);
    expect(names).toContain("kinde-state");
    expect(names).not.toContain("kinde-state.chunk.1");
    expect(names).toContain("kinde-stateBackup");
    expect(names).toContain("kinde-stateBackup.chunk.1");
    expectParentDomain(store, "kinde-state");
    expectParentDomain(store, "kinde-stateBackup");
    expectParentDomain(store, "kinde-stateBackup.chunk.1");
    expect(await storage.getSessionItem(StorageKeys.state)).toBe("short");
    expect(await storage.getSessionItem(ExtraKeys.stateBackup)).toBe(
      backupValue,
    );
  });

  it("removing an item expires every domain-scoped chunk", async () => {
    const { storage, store } = createStorage();
    const longValue = "s".repeat(MAX_COOKIE_LENGTH + 10);
    const backupValue = "b".repeat(MAX_COOKIE_LENGTH + 10);
    await storage.setSessionItem(StorageKeys.state, longValue);
    await storage.setSessionItem(ExtraKeys.stateBackup, backupValue);

    await storage.removeSessionItem(StorageKeys.state);

    const names = store.getAll().map((cookie) => cookie.name);
    expect(names).not.toContain("kinde-state");
    expect(names).not.toContain("kinde-state.chunk.1");
    expect(names).toContain("kinde-stateBackup");
    expect(names).toContain("kinde-stateBackup.chunk.1");
    expectParentDomain(store, "kinde-stateBackup");
    expectParentDomain(store, "kinde-stateBackup.chunk.1");
    expect(await storage.getSessionItem(StorageKeys.state)).toBeNull();
    expect(await storage.getSessionItem(ExtraKeys.stateBackup)).toBe(
      backupValue,
    );
  });

  it("middleware replacement expires domain-scoped chunks and the same request reads the new value", async () => {
    const { storage, reqStore, respStore } = createMiddlewareStorage();
    const longValue = "s".repeat(MAX_COOKIE_LENGTH + 10);
    const backupValue = "b".repeat(MAX_COOKIE_LENGTH + 10);
    await storage.setSessionItem(StorageKeys.state, longValue);
    await storage.setSessionItem(ExtraKeys.stateBackup, backupValue);

    await storage.setSessionItem(StorageKeys.state, "short");

    const respNames = respStore.getAll().map((cookie) => cookie.name);
    expect(respNames).toContain("kinde-state");
    expect(respNames).not.toContain("kinde-state.chunk.1");
    expect(respNames).toContain("kinde-stateBackup");
    expect(respNames).toContain("kinde-stateBackup.chunk.1");
    expectParentDomain(respStore, "kinde-state");
    expectParentDomain(respStore, "kinde-stateBackup");
    expectParentDomain(respStore, "kinde-stateBackup.chunk.1");

    expect(reqStore.getAll().map((cookie) => cookie.name)).not.toContain(
      "kinde-state.chunk.1",
    );
    expect(await storage.getSessionItem(StorageKeys.state)).toBe("short");
    expect(await storage.getSessionItem(ExtraKeys.stateBackup)).toBe(
      backupValue,
    );
  });

  it("middleware removal expires domain-scoped chunks and the same request reads null", async () => {
    const { storage, reqStore, respStore } = createMiddlewareStorage();
    const longValue = "s".repeat(MAX_COOKIE_LENGTH + 10);
    const backupValue = "b".repeat(MAX_COOKIE_LENGTH + 10);
    await storage.setSessionItem(StorageKeys.state, longValue);
    await storage.setSessionItem(ExtraKeys.stateBackup, backupValue);

    await storage.removeSessionItem(StorageKeys.state);

    const respNames = respStore.getAll().map((cookie) => cookie.name);
    expect(respNames).not.toContain("kinde-state");
    expect(respNames).not.toContain("kinde-state.chunk.1");
    expect(respNames).toContain("kinde-stateBackup");
    expect(respNames).toContain("kinde-stateBackup.chunk.1");
    expectParentDomain(respStore, "kinde-stateBackup");
    expectParentDomain(respStore, "kinde-stateBackup.chunk.1");

    expect(reqStore.getAll().map((cookie) => cookie.name)).not.toContain(
      "kinde-state",
    );
    expect(reqStore.getAll().map((cookie) => cookie.name)).not.toContain(
      "kinde-state.chunk.1",
    );
    expect(await storage.getSessionItem(StorageKeys.state)).toBeNull();
    expect(await storage.getSessionItem(ExtraKeys.stateBackup)).toBe(
      backupValue,
    );
  });
});
