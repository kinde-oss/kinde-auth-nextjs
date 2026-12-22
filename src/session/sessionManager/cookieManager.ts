import { StorageKeys, type SessionManager, SessionBase } from "@kinde/js-utils";
import {
  GLOBAL_COOKIE_OPTIONS,
  MAX_COOKIE_LENGTH,
  TWENTY_NINE_DAYS,
} from "../../utils/constants";
import { isKindeSessionCookieName } from "../../utils/isKindeSessionCookieName";
import { CookieStorageSettings } from "./settings";
import destr from "destr";
import { isAppRouter } from "../../utils/isAppRouter.js";
import { config } from "../../config/index";
import { NextRequest, NextResponse } from "next/server.js";

/**
 * Subset of the next/headers cookie store used by this class.
 * Defined locally so Next 12 bundles never import next/headers at load time.
 */
interface CookieStore {
  getAll(): { name: string; value: string }[];
  get(name: string): { name: string; value: string } | undefined;
  has(name: string): boolean;
  set(name: string, value: string, options?: Record<string, unknown>): unknown;
  delete(name: string): unknown;
}

export const cookieStorageSettings: CookieStorageSettings = {
  keyPrefix: "kinde-",
  maxLength: MAX_COOKIE_LENGTH, // stay under common cookie size limits per chunk
  useInsecureForRefreshToken: false,
};

export class CookieStorage<V extends string = StorageKeys>
  extends SessionBase<V>
  implements SessionManager<V>
{
  asyncStore = true;

  public req: NextRequest | undefined;
  public resp: NextResponse | undefined;
  private _cookieStore: CookieStore | undefined;

  sessionState = { persistent: true };

  constructor(
    req: NextRequest | undefined,
    resp: NextResponse | undefined,
    options: { persistent: boolean } = { persistent: true },
  ) {
    super();
    this.req = req;
    this.resp = resp;
    this.sessionState = options;
  }

  /**
   * Check if we're in middleware context (both req and resp provided)
   * In middleware, we must use resp.cookies for mutations (Next.js < 15 requirement)
   */
  private isMiddlewareContext(): boolean {
    return !!(this.req && this.resp);
  }

  private shouldDeleteSessionCookie(name: string): boolean {
    const { keyPrefix } = cookieStorageSettings;
    if (name.startsWith(keyPrefix)) {
      return true;
    }
    return isKindeSessionCookieName(name);
  }

  private static readonly CHUNK_SEPARATOR = ".chunk.";
  private static readonly CHUNK_HEADER_PREFIX = "kinde:v1:";
  private static readonly MAX_BROWSER_COOKIE_BYTES = 4096;

  /**
   * Encode item keys so no logical key can contain a literal `.` (and therefore
   * cannot collide with `.chunk.<index>` continuation cookie names).
   */
  private getPrefixedKey(itemKey: V | StorageKeys): string {
    const encodedKey = encodeURIComponent(String(itemKey)).replace(
      /\./g,
      "%2E",
    );
    return `${cookieStorageSettings.keyPrefix}${encodedKey}`;
  }

  private getChunkCookieName(prefixedKey: string, index: number): string {
    return index === 0
      ? prefixedKey
      : `${prefixedKey}${CookieStorage.CHUNK_SEPARATOR}${index}`;
  }

  /**
   * A cookie belongs to itemKey when its name is the exact prefixed key, or
   * that key plus `.chunk.<positive integer>` (e.g. `.chunk.1`, `.chunk.2`).
   * Prefix-similar independent keys such as `kinde-stateBackup` or `kinde-x1`
   * do not match and are left alone.
   */
  private isSessionItemCookie(name: string, prefixedKey: string): boolean {
    if (name === prefixedKey) {
      return true;
    }
    const chunkPrefix = `${prefixedKey}${CookieStorage.CHUNK_SEPARATOR}`;
    if (!name.startsWith(chunkPrefix)) {
      return false;
    }
    const suffix = name.slice(chunkPrefix.length);
    return /^[1-9]\d*$/.test(suffix);
  }

  private createChunkGeneration(): string {
    return Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  }

  private splitValueIntoChunks(
    itemValueString: string,
    prefixedKey: string,
    getBudget: (index: number) => number,
  ): string[] {
    const chunks: string[] = [];
    let currentChunk = "";
    let currentEncodedLength = 0;
    let budget = getBudget(0);

    for (const char of itemValueString) {
      const encodedLength = encodeURIComponent(char).length;
      if (
        currentChunk.length > 0 &&
        currentEncodedLength + encodedLength > budget
      ) {
        chunks.push(currentChunk);
        currentChunk = "";
        currentEncodedLength = 0;
        budget = getBudget(chunks.length);
      }
      if (encodedLength > budget) {
        throw new RangeError(
          `Cookie key "${prefixedKey}" leaves insufficient space for chunk value.`,
        );
      }
      currentChunk += char;
      currentEncodedLength += encodedLength;
    }

    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    return chunks;
  }

  private prepareChunks(itemValue: unknown, prefixedKey: string): string[] {
    if (itemValue === undefined) {
      return [];
    }
    const itemValueString =
      typeof itemValue === "object"
        ? JSON.stringify(itemValue)
        : String(itemValue);

    const getChunkBudget = (index: number): number => {
      const nameLength = this.getChunkCookieName(prefixedKey, index).length;
      return Math.min(
        MAX_COOKIE_LENGTH,
        CookieStorage.MAX_BROWSER_COOKIE_BYTES - nameLength,
      );
    };

    const unframedChunks = this.splitValueIntoChunks(
      itemValueString,
      prefixedKey,
      getChunkBudget,
    );

    if (
      unframedChunks.length <= 1 &&
      !itemValueString.startsWith(CookieStorage.CHUNK_HEADER_PREFIX)
    ) {
      return unframedChunks;
    }

    const generation = this.createChunkGeneration();
    const baseHeaderReserve = encodeURIComponent(
      `${CookieStorage.CHUNK_HEADER_PREFIX}${generation}:9999:`,
    ).length;
    const continuationHeaderLength = encodeURIComponent(
      `${CookieStorage.CHUNK_HEADER_PREFIX}${generation}:`,
    ).length;

    const payloads = this.splitValueIntoChunks(
      itemValueString,
      prefixedKey,
      (index) =>
        getChunkBudget(index) -
        (index === 0 ? baseHeaderReserve : continuationHeaderLength),
    );

    return payloads.map((payload, index) =>
      index === 0
        ? `${CookieStorage.CHUNK_HEADER_PREFIX}${generation}:${payloads.length}:${payload}`
        : `${CookieStorage.CHUNK_HEADER_PREFIX}${generation}:${payload}`,
    );
  }

  /**
   * next/headers does not exist on Next 12. Import it only when a call site
   * actually needs cookies(), so module evaluation stays valid on Next 12.
   */
  private async loadCookieStoreFromNextHeaders(): Promise<CookieStore> {
    let cookies: () => CookieStore | Promise<CookieStore>;
    try {
      ({ cookies } = (await import("next/headers")) as unknown as {
        cookies: () => CookieStore | Promise<CookieStore>;
      });
    } catch {
      throw new Error(
        "Kinde: Failed to read cookies (are you using a Next.js version prior to 13?)",
      );
    }
    return await cookies();
  }

  /**
   * Middleware writes must update resp.cookies (Set-Cookie) and the request jar
   * that ensureCookieStore caches. Response mutations do not flow back into
   * req.cookies, so getSessionItem and destroySession would otherwise miss them.
   */
  private syncMiddlewareReadCookie(name: string, value: string | null): void {
    const requestStore = this.req?.cookies as unknown as
      CookieStore | undefined;
    const stores: CookieStore[] = [];
    if (requestStore) {
      stores.push(requestStore);
    }
    if (this._cookieStore && this._cookieStore !== requestStore) {
      stores.push(this._cookieStore);
    }
    for (const store of stores) {
      if (value === null) {
        store.delete(name);
      } else {
        store.set(name, value);
      }
    }
  }

  /**
   * Resolve the active cookie store for the current request.
   * Ambient App Router stores from next/headers are resolved per call rather
   * than cached on the instance so reusing CookieStorage across requests never
   * leaks one request's cookie jar into another.
   */
  private async ensureCookieStore(): Promise<CookieStore> {
    if (this._cookieStore) {
      return this._cookieStore;
    }

    // Middleware cannot use cookies() on Next.js < 15. Read the request jar;
    // writes mirror into it via syncMiddlewareReadCookie.
    if (this.isMiddlewareContext() && this.req) {
      return this.req.cookies as unknown as CookieStore;
    }

    if (!this.req || isAppRouter(this.req)) {
      return await this.loadCookieStoreFromNextHeaders();
    } else {
      throw new Error(
        "This store should make use of the request cookies provided by the middleware.",
      );
    }
  }

  /**
   * Browsers key cookies by name, domain, and path. A name-only delete expires
   * a host-only cookie and leaves a domain-scoped cookie in place.
   */
  private expireSessionCookie(store: CookieStore, name: string): void {
    store.set(name, "", {
      domain: config.cookieDomain ? config.cookieDomain : undefined,
      maxAge: 0,
      ...GLOBAL_COOKIE_OPTIONS,
    });
  }

  /**
   * Clears all tracked items from the cookie store.
   * @returns {void}
   */
  async destroySession(): Promise<void> {
    const cookieStore = await this.ensureCookieStore();
    const cookiesToDelete = cookieStore
      .getAll()
      .map((c) => c.name)
      .filter((key) => this.shouldDeleteSessionCookie(key));

    // In middleware context, use resp.cookies (Next.js < 15 requirement)
    if (this.isMiddlewareContext() && this.resp) {
      cookiesToDelete.forEach((key) => {
        this.expireSessionCookie(
          this.resp!.cookies as unknown as CookieStore,
          key,
        );
        this.syncMiddlewareReadCookie(key, null);
      });
    } else {
      // In Server Actions/Route Handlers, use cookieStore
      cookiesToDelete.forEach((key) => {
        this.expireSessionCookie(cookieStore, key);
      });
    }
    this.notifyListeners();
  }

  /**
   * Sets the provided key-value store into cookies (split into chunks if needed).
   */
  async setSessionItem(
    itemKey: V | StorageKeys,
    itemValue: unknown,
  ): Promise<void> {
    const cookieStore = await this.ensureCookieStore();
    const prefixedKey = this.getPrefixedKey(itemKey);

    const chunks = this.prepareChunks(itemValue, prefixedKey);

    const keysToDelete: string[] = [];
    for (const { name } of cookieStore.getAll()) {
      if (this.isSessionItemCookie(name, prefixedKey)) {
        keysToDelete.push(name);
      }
    }

    const cookieOptions = {
      maxAge: this.sessionState.persistent ? TWENTY_NINE_DAYS : undefined,
      domain: config.cookieDomain ? config.cookieDomain : undefined,
      ...GLOBAL_COOKIE_OPTIONS,
    };

    // In middleware context, use resp.cookies (Next.js < 15 requirement)
    if (this.isMiddlewareContext() && this.resp) {
      for (const key of keysToDelete) {
        this.expireSessionCookie(
          this.resp.cookies as unknown as CookieStore,
          key,
        );
        this.syncMiddlewareReadCookie(key, null);
      }

      for (const [index, value] of chunks.entries()) {
        const name = this.getChunkCookieName(prefixedKey, index);
        this.resp.cookies.set(name, value, cookieOptions);
        this.syncMiddlewareReadCookie(name, value);
      }
    } else {
      for (const key of keysToDelete) {
        this.expireSessionCookie(cookieStore, key);
      }

      for (const [index, value] of chunks.entries()) {
        cookieStore.set(
          this.getChunkCookieName(prefixedKey, index),
          value,
          cookieOptions,
        );
      }
    }
    this.notifyListeners();
  }

  /**
   * Gets the value for the provided key from cookies, reassembling chunks.
   */
  async getSessionItem(itemKey: V | StorageKeys): Promise<unknown | null> {
    const cookieStore = await this.ensureCookieStore();
    const prefixedKey = this.getPrefixedKey(itemKey);
    const item = cookieStore.get(prefixedKey);
    if (!item || item.value === "") return null;
    let itemValue = "";
    try {
      if (item.value.startsWith(CookieStorage.CHUNK_HEADER_PREFIX)) {
        const rest = item.value.slice(CookieStorage.CHUNK_HEADER_PREFIX.length);
        const firstSep = rest.indexOf(":");
        const secondSep =
          firstSep === -1 ? -1 : rest.indexOf(":", firstSep + 1);
        if (firstSep === -1 || secondSep === -1) {
          return null;
        }
        const generation = rest.slice(0, firstSep);
        const totalChunks = Number(rest.slice(firstSep + 1, secondSep));
        if (!Number.isInteger(totalChunks) || totalChunks < 1) {
          return null;
        }
        itemValue = rest.slice(secondSep + 1);
        const continuationPrefix = `${CookieStorage.CHUNK_HEADER_PREFIX}${generation}:`;
        for (let index = 1; index < totalChunks; index++) {
          const key = this.getChunkCookieName(prefixedKey, index);
          const chunk = cookieStore.get(key);
          if (!chunk || !chunk.value.startsWith(continuationPrefix)) {
            return null;
          }
          itemValue += chunk.value.slice(continuationPrefix.length);
        }
      } else {
        itemValue = item.value;
      }
      return destr(itemValue);
    } catch (error) {
      if (config.isDebugMode)
        console.error("Failed to parse session item app router:", error);
      return itemValue;
    }
  }

  /**
   * Removes all cookie parts associated with the provided key.
   */
  async removeSessionItem(itemKey: V | StorageKeys): Promise<void> {
    const cookieStore = await this.ensureCookieStore();
    const prefixedKey = this.getPrefixedKey(itemKey);
    // In middleware context, use resp.cookies (Next.js < 15 requirement)
    if (this.isMiddlewareContext() && this.resp) {
      for (const { name } of cookieStore.getAll()) {
        if (this.isSessionItemCookie(name, prefixedKey)) {
          this.expireSessionCookie(
            this.resp.cookies as unknown as CookieStore,
            name,
          );
          this.syncMiddlewareReadCookie(name, null);
        }
      }
    } else {
      for (const { name } of cookieStore.getAll()) {
        if (this.isSessionItemCookie(name, prefixedKey)) {
          this.expireSessionCookie(cookieStore, name);
        }
      }
    }
    this.notifyListeners();
  }

  private getCookieOptions(): Record<string, unknown> {
    return {
      maxAge: this.sessionState.persistent ? TWENTY_NINE_DAYS : undefined,
      domain: config.cookieDomain ? config.cookieDomain : undefined,
      ...GLOBAL_COOKIE_OPTIONS,
    };
  }

  private rollbackCookies(
    cookieStore: CookieStore,
    snapshot: Map<string, string | undefined>,
    cookieOptions: Record<string, unknown>,
  ): void {
    const isMiddleware = this.isMiddlewareContext() && this.resp;
    const writeStore = isMiddleware
      ? (this.resp!.cookies as unknown as CookieStore)
      : cookieStore;

    for (const [name, previousValue] of snapshot.entries()) {
      if (previousValue === undefined) {
        this.expireSessionCookie(writeStore, name);
        if (isMiddleware) {
          this.syncMiddlewareReadCookie(name, null);
        }
      } else {
        writeStore.set(name, previousValue, cookieOptions);
        if (isMiddleware) {
          this.syncMiddlewareReadCookie(name, previousValue);
        }
      }
    }
  }

  /**
   * Sets multiple items atomically, validating all items before mutating cookies,
   * rolling back on write failure, and notifying listeners once on completion.
   */
  async setItems(items: Partial<Record<V, unknown>>): Promise<void> {
    const entries = Object.entries(items);
    if (entries.length === 0) {
      return;
    }

    const prepared = entries.map(([key, value]) => {
      const prefixedKey = this.getPrefixedKey(key as V);
      return {
        prefixedKey,
        chunks: this.prepareChunks(value, prefixedKey),
      };
    });

    const cookieStore = await this.ensureCookieStore();
    const existingCookies = cookieStore.getAll();
    const existingMap = new Map(existingCookies.map((c) => [c.name, c.value]));
    const cookieOptions = this.getCookieOptions();

    const keysToDelete = new Set<string>();
    const snapshot = new Map<string, string | undefined>();

    for (const { prefixedKey, chunks } of prepared) {
      for (const { name, value } of existingCookies) {
        if (this.isSessionItemCookie(name, prefixedKey)) {
          keysToDelete.add(name);
          if (!snapshot.has(name)) {
            snapshot.set(name, value);
          }
        }
      }
      for (let index = 0; index < chunks.length; index++) {
        const name = this.getChunkCookieName(prefixedKey, index);
        if (!snapshot.has(name)) {
          snapshot.set(name, existingMap.get(name));
        }
      }
    }

    const isMiddleware = this.isMiddlewareContext() && this.resp;
    const writeStore = isMiddleware
      ? (this.resp!.cookies as unknown as CookieStore)
      : cookieStore;

    try {
      for (const key of keysToDelete) {
        this.expireSessionCookie(writeStore, key);
        if (isMiddleware) {
          this.syncMiddlewareReadCookie(key, null);
        }
      }

      for (const { prefixedKey, chunks } of prepared) {
        for (const [index, value] of chunks.entries()) {
          const name = this.getChunkCookieName(prefixedKey, index);
          writeStore.set(name, value, cookieOptions);
          if (isMiddleware) {
            this.syncMiddlewareReadCookie(name, value);
          }
        }
      }
    } catch (error) {
      this.rollbackCookies(cookieStore, snapshot, cookieOptions);
      throw error;
    }

    this.notifyListeners();
  }

  /**
   * Removes multiple items atomically, rolling back on write failure,
   * and notifying listeners once on completion.
   */
  async removeItems(...items: V[]): Promise<void> {
    if (items.length === 0) {
      return;
    }

    const cookieStore = await this.ensureCookieStore();
    const existingCookies = cookieStore.getAll();
    const prefixedKeys = items.map((item) => this.getPrefixedKey(item));
    const snapshot = new Map<string, string | undefined>();

    for (const { name, value } of existingCookies) {
      if (
        prefixedKeys.some((prefixedKey) =>
          this.isSessionItemCookie(name, prefixedKey),
        )
      ) {
        snapshot.set(name, value);
      }
    }

    const isMiddleware = this.isMiddlewareContext() && this.resp;
    const writeStore = isMiddleware
      ? (this.resp!.cookies as unknown as CookieStore)
      : cookieStore;
    const cookieOptions = this.getCookieOptions();

    try {
      for (const name of snapshot.keys()) {
        this.expireSessionCookie(writeStore, name);
        if (isMiddleware) {
          this.syncMiddlewareReadCookie(name, null);
        }
      }
    } catch (error) {
      this.rollbackCookies(cookieStore, snapshot, cookieOptions);
      throw error;
    }

    this.notifyListeners();
  }
}
