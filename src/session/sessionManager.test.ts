import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  isDebugMode: false,
  cookieDomain: undefined as string | undefined,
}));

const mockCookies = vi.hoisted(() => vi.fn());

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("next/headers", () => ({ cookies: mockCookies }));

import {
  sessionManager,
  appRouterSessionManager,
  pageRouterSessionManager,
} from "./sessionManager";
import {
  TWENTY_NINE_DAYS,
  MAX_COOKIE_LENGTH,
  GLOBAL_COOKIE_OPTIONS,
} from "../utils/constants";

type CookieEntry = { name: string; value: string };

const createCookieStore = (initial: Record<string, string> = {}) => {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    store,
    get: vi.fn((name: string) =>
      store.has(name)
        ? ({ name, value: store.get(name) } as CookieEntry)
        : undefined,
    ),
    has: vi.fn((name: string) => store.has(name)),
    getAll: vi.fn(() =>
      [...store.entries()].map(([name, value]) => ({ name, value })),
    ),
    set: vi.fn((name: string, value: string) => {
      store.set(name, value);
    }),
    delete: vi.fn((name: string) => {
      store.delete(name);
    }),
  };
};

const createPageRes = (initial?: string | string[]) => {
  let header: string | string[] | undefined = initial;
  return {
    getHeader: vi.fn(() => header),
    setHeader: vi.fn((_name: string, value: string | string[]) => {
      header = value;
    }),
    get header() {
      return header;
    },
  };
};

describe("sessionManager", () => {
  beforeEach(() => {
    mockConfig.isDebugMode = false;
    mockConfig.cookieDomain = undefined;
    mockCookies.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("factory", () => {
    it("uses next/headers cookies when no request is supplied", async () => {
      const cookieStore = createCookieStore({ foo: "bar" });
      mockCookies.mockResolvedValue(cookieStore);

      const session = await sessionManager();

      expect(mockCookies).toHaveBeenCalledWith();
      expect(session.getSessionItem("foo")).toBe("bar");
      expect((session as any).persistent).toBe(true);
    });

    it("uses next/headers cookies for app router requests", async () => {
      const cookieStore = createCookieStore({ foo: "bar" });
      mockCookies.mockResolvedValue(cookieStore);
      const req = new Request("https://example.com");
      const res = {};

      const session = await sessionManager(req as any, res as any, {
        persistent: false,
      });

      expect(mockCookies).toHaveBeenCalledWith(req, res);
      expect((session as any).persistent).toBe(false);
      expect(session.getSessionItem("foo")).toBe("bar");
    });

    it("uses request cookies for page router requests", async () => {
      const req = { cookies: { foo: "bar" } };
      const session = await sessionManager(req as any, undefined, {});

      expect(mockCookies).not.toHaveBeenCalled();
      expect(session.getSessionItem("foo")).toBe("bar");
      expect((session as any).persistent).toBe(true);
    });
  });

  describe("appRouterSessionManager", () => {
    it("exposes a mutable persistent flag defaulting to true", () => {
      const session = appRouterSessionManager(createCookieStore());
      expect(session.persistent).toBe(true);
      session.persistent = false;
      expect(session.persistent).toBe(false);
    });

    describe("getSessionItem", () => {
      it("returns null when the cookie is missing", () => {
        const session = appRouterSessionManager(createCookieStore());
        expect(session.getSessionItem("missing")).toBeNull();
      });

      it("joins split cookies and parses JSON", () => {
        const cookieStore = createCookieStore({
          user: '{"id":"kp_1",',
          user1: '"name":"Jane"}',
        });
        const session = appRouterSessionManager(cookieStore);
        expect(session.getSessionItem("user")).toEqual({
          id: "kp_1",
          name: "Jane",
        });
      });

      it("returns plain strings untouched", () => {
        const session = appRouterSessionManager(
          createCookieStore({ access_token: "abc.def.ghi" }),
        );
        expect(session.getSessionItem("access_token")).toBe("abc.def.ghi");
      });

      it("falls back to the raw value when reading fails (debug off)", () => {
        const errorSpy = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        const cookieStore = createCookieStore({ foo: "raw" });
        cookieStore.has.mockImplementation(() => {
          throw new Error("boom");
        });
        const session = appRouterSessionManager(cookieStore);

        expect(session.getSessionItem("foo")).toBe("raw");
        expect(errorSpy).not.toHaveBeenCalled();
      });

      it("returns the partially joined value and logs when debug is on", () => {
        mockConfig.isDebugMode = true;
        const errorSpy = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        const cookieStore = createCookieStore({ foo: "part1", foo1: "part2" });
        let calls = 0;
        cookieStore.has.mockImplementation(() => {
          calls++;
          if (calls > 1) throw new Error("boom");
          return true;
        });
        const session = appRouterSessionManager(cookieStore);

        expect(session.getSessionItem("foo")).toBe("part1");
        expect(errorSpy).toHaveBeenCalledWith(
          "Failed to parse session item app router:",
          expect.any(Error),
        );
      });
    });

    describe("setSessionItem", () => {
      it("stores strings with persistent cookie options", () => {
        const cookieStore = createCookieStore();
        const session = appRouterSessionManager(cookieStore);

        session.setSessionItem("access_token", "token");

        expect(cookieStore.set).toHaveBeenCalledWith("access_token", "token", {
          maxAge: TWENTY_NINE_DAYS,
          domain: undefined,
          ...GLOBAL_COOKIE_OPTIONS,
        });
      });

      it("serialises objects, uses cookie domain and omits maxAge when not persistent", () => {
        mockConfig.cookieDomain = "example.com";
        const cookieStore = createCookieStore();
        const session = appRouterSessionManager(cookieStore, false);

        session.setSessionItem("user", { id: "kp_1" });

        expect(cookieStore.set).toHaveBeenCalledWith(
          "user",
          JSON.stringify({ id: "kp_1" }),
          {
            maxAge: undefined,
            domain: "example.com",
            ...GLOBAL_COOKIE_OPTIONS,
          },
        );
      });

      it("splits long values across numbered cookies and clears old chunks", () => {
        const cookieStore = createCookieStore({
          big: "old",
          big1: "old",
          big2: "old",
          other: "keep",
        });
        const session = appRouterSessionManager(cookieStore);
        const value = "a".repeat(MAX_COOKIE_LENGTH) + "b".repeat(10);

        session.setSessionItem("big", value);

        expect(cookieStore.delete).toHaveBeenCalledWith("big");
        expect(cookieStore.delete).toHaveBeenCalledWith("big1");
        expect(cookieStore.delete).toHaveBeenCalledWith("big2");
        expect(cookieStore.delete).not.toHaveBeenCalledWith("other");
        expect([...cookieStore.store.keys()].sort()).toEqual([
          "big",
          "big1",
          "other",
        ]);
        expect(cookieStore.store.get("big")).toBe(
          "a".repeat(MAX_COOKIE_LENGTH),
        );
        expect(cookieStore.store.get("big1")).toBe("b".repeat(10));
        expect(session.getSessionItem("big")).toBe(value);
      });

      it("only deletes when value is undefined", () => {
        const cookieStore = createCookieStore({ foo: "bar" });
        const session = appRouterSessionManager(cookieStore);

        session.setSessionItem("foo", undefined);

        expect(cookieStore.delete).toHaveBeenCalledWith("foo");
        expect(cookieStore.set).not.toHaveBeenCalled();
      });

      it("deletes cookies that merely share the key prefix (current behaviour)", () => {
        const cookieStore = createCookieStore({
          access_token_payload: "payload",
        });
        const session = appRouterSessionManager(cookieStore);

        session.setSessionItem("access_token", "token");

        expect(cookieStore.delete).toHaveBeenCalledWith("access_token_payload");
      });
    });

    it("removeSessionItem deletes the item and its chunks", () => {
      const cookieStore = createCookieStore({
        foo: "1",
        foo1: "2",
        bar: "3",
      });
      const session = appRouterSessionManager(cookieStore);

      session.removeSessionItem("foo");

      expect([...cookieStore.store.keys()]).toEqual(["bar"]);
    });

    it("destroySession expires only Kinde cookies", () => {
      mockConfig.cookieDomain = "example.com";
      const cookieStore = createCookieStore({
        access_token: "a",
        access_token1: "b",
        id_token: "c",
        refresh_token: "d",
        unrelated: "e",
      });
      const session = appRouterSessionManager(cookieStore);

      session.destroySession();

      const expired = cookieStore.set.mock.calls.map((c) => c[0]);
      expect(expired.sort()).toEqual([
        "access_token",
        "access_token1",
        "id_token",
        "refresh_token",
      ]);
      expect(cookieStore.set).toHaveBeenCalledWith("access_token", "", {
        domain: "example.com",
        maxAge: 0,
        ...GLOBAL_COOKIE_OPTIONS,
      });
      expect(cookieStore.store.get("unrelated")).toBe("e");
    });

    it("destroySession expires the cookies of a sign-in in progress", () => {
      const cookieStore = createCookieStore({
        "ac-state-key": "a",
        post_login_redirect_url: "b",
      });

      appRouterSessionManager(cookieStore).destroySession();

      const expired = cookieStore.set.mock.calls.map((c) => c[0]);
      expect(expired.sort()).toEqual([
        "ac-state-key",
        "post_login_redirect_url",
      ]);
    });

    it("destroySession omits domain when not configured", () => {
      const cookieStore = createCookieStore({ user: "a" });
      appRouterSessionManager(cookieStore).destroySession();
      expect(cookieStore.set).toHaveBeenCalledWith("user", "", {
        domain: undefined,
        maxAge: 0,
        ...GLOBAL_COOKIE_OPTIONS,
      });
    });
  });

  describe("pageRouterSessionManager", () => {
    it("exposes a mutable persistent flag", () => {
      const session = pageRouterSessionManager({ cookies: {} } as any);
      expect(session.persistent).toBe(true);
      session.persistent = false;
      expect(session.persistent).toBe(false);
    });

    describe("getSessionItem", () => {
      it("returns undefined when the cookie is missing", () => {
        const session = pageRouterSessionManager({ cookies: {} } as any);
        expect(session.getSessionItem("foo")).toBeUndefined();
      });

      it("joins split cookies and parses JSON objects", () => {
        const session = pageRouterSessionManager({
          cookies: { user: '{"id":', user1: '"kp_1"}' },
        } as any);
        expect(session.getSessionItem("user")).toEqual({ id: "kp_1" });
      });

      it("returns non-object JSON as the raw string", () => {
        const session = pageRouterSessionManager({
          cookies: { count: "42" },
        } as any);
        expect(session.getSessionItem("count")).toBe("42");
      });

      it("returns unparsable strings without logging when debug is off", () => {
        const errorSpy = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        const session = pageRouterSessionManager({
          cookies: { token: "abc.def" },
        } as any);
        expect(session.getSessionItem("token")).toBe("abc.def");
        expect(errorSpy).not.toHaveBeenCalled();
      });

      it("logs JSON parse errors when debug is on", () => {
        mockConfig.isDebugMode = true;
        const errorSpy = vi
          .spyOn(console, "error")
          .mockImplementation(() => {});
        const session = pageRouterSessionManager({
          cookies: { token: "abc.def" },
        } as any);
        expect(session.getSessionItem("token")).toBe("abc.def");
        expect(errorSpy).toHaveBeenCalledWith(
          "Failed to parse session item:",
          expect.any(SyntaxError),
        );
      });

      it.each([false, true])(
        "returns the first cookie when reading chunks throws (debug %s)",
        (debug) => {
          mockConfig.isDebugMode = debug;
          const errorSpy = vi
            .spyOn(console, "error")
            .mockImplementation(() => {});
          let reads = 0;
          const cookies = new Proxy({} as Record<string, string>, {
            get: (_t, key) => {
              reads++;
              if (reads > 1) throw new Error("boom");
              return key === "foo" ? "value" : undefined;
            },
          });
          const session = pageRouterSessionManager({ cookies } as any);

          expect(session.getSessionItem("foo")).toBe("value");
          if (debug) {
            expect(errorSpy).toHaveBeenCalledWith(
              "Failed to read session item:",
              expect.any(Error),
            );
          } else {
            expect(errorSpy).not.toHaveBeenCalled();
          }
        },
      );
    });

    describe("setSessionItem", () => {
      it("writes a persistent cookie header", async () => {
        const res = createPageRes();
        const session = pageRouterSessionManager({ cookies: {} } as any, res);

        await session.setSessionItem("access_token", "token");

        expect(res.setHeader).toHaveBeenCalledTimes(1);
        const [name, value] = res.setHeader.mock.calls[0];
        expect(name).toBe("Set-Cookie");
        expect(value).toEqual([
          expect.stringMatching(/^access_token=token; Max-Age=2505600; /),
        ]);
        expect(value[0]).toContain("HttpOnly");
        expect(value[0]).toContain("SameSite=Lax");
      });

      it("serialises objects, keeps unrelated cookies and splits long values", async () => {
        mockConfig.cookieDomain = "example.com";
        const res = createPageRes("other=1");
        const session = pageRouterSessionManager(
          { cookies: { user: "old" } } as any,
          res,
          false,
        );
        const big = { data: "x".repeat(MAX_COOKIE_LENGTH) };

        await session.setSessionItem("user", big);

        const header = res.header as string[];
        expect(header[0]).toBe("other=1");
        // the deletion cookie for "user" is filtered back out by prefix
        expect(header.filter((c) => c.startsWith("user="))).toHaveLength(1);
        expect(header[1]).toMatch(/^user=/);
        expect(header[2]).toMatch(/^user1=/);
        expect(header[1]).toContain("Domain=example.com");
        expect(header[1]).not.toContain("Max-Age");
        const joined =
          decodeURIComponent(header[1].split(";")[0].slice("user=".length)) +
          decodeURIComponent(header[2].split(";")[0].slice("user1=".length));
        expect(JSON.parse(joined)).toEqual(big);
      });

      it("expires chunk cookies left over from a longer previous value", async () => {
        const res = createPageRes();
        const session = pageRouterSessionManager(
          {
            cookies: {
              access_token: "old-part-0",
              access_token1: "old-part-1",
              access_token2: "old-part-2",
            },
          } as any,
          res,
        );

        await session.setSessionItem("access_token", "short");

        const header = res.header as string[];
        expect(header).toEqual([
          expect.stringMatching(/^access_token1=; Max-Age=-1/),
          expect.stringMatching(/^access_token2=; Max-Age=-1/),
          expect.stringMatching(/^access_token=short; Max-Age=2505600/),
        ]);
      });

      it("keeps chunk cookies that the new value still uses", async () => {
        const res = createPageRes();
        const session = pageRouterSessionManager(
          { cookies: { user: "a", user1: "b" } } as any,
          res,
        );

        await session.setSessionItem("user", "x".repeat(MAX_COOKIE_LENGTH + 1));

        const header = res.header as string[];
        expect(header).toHaveLength(2);
        expect(header[0]).toMatch(/^user=x+;/);
        expect(header[1]).toMatch(/^user1=x;/);
      });

      it("does not set a header when value is undefined", async () => {
        const res = createPageRes(["a=1"]);
        const session = pageRouterSessionManager(
          { cookies: { foo: "1" } } as any,
          res,
        );
        await session.setSessionItem("foo", undefined);
        expect(res.setHeader).not.toHaveBeenCalled();
      });

      it("tolerates a missing response", async () => {
        const session = pageRouterSessionManager({ cookies: {} } as any);
        await expect(
          session.setSessionItem("foo", "bar"),
        ).resolves.toBeUndefined();
      });
    });

    describe("removeSessionItem", () => {
      it("expires the request cookie and existing response cookies for the key", async () => {
        mockConfig.cookieDomain = "example.com";
        const res = createPageRes(["foo=new; Path=/", "bar=1"]);
        const session = pageRouterSessionManager(
          { cookies: { foo: "old" } } as any,
          res,
        );

        await session.removeSessionItem("foo");

        const header = res.header as string[];
        expect(header).toHaveLength(3);
        expect(header[0]).toMatch(/^foo=; Max-Age=-1; Domain=example.com/);
        expect(header[1]).toBe("bar=1");
        expect(header[2]).toMatch(/^foo=; Max-Age=-1/);
      });

      it("expires matching response cookies without a domain", async () => {
        const res = createPageRes(["foo1=chunk"]);
        const session = pageRouterSessionManager({ cookies: {} } as any, res);

        await session.removeSessionItem("foo");

        const header = res.header as string[];
        expect(header).toHaveLength(1);
        expect(header[0]).toMatch(/^foo1=; Max-Age=-1/);
        expect(header[0]).not.toContain("Domain");
      });

      it("handles a non-array header without request cookie", async () => {
        const res = createPageRes("bar=1");
        const session = pageRouterSessionManager({ cookies: {} } as any, res);

        await session.removeSessionItem("foo");

        expect(res.header).toEqual(["bar=1"]);
      });

      it("tolerates a missing response", async () => {
        const session = pageRouterSessionManager({
          cookies: { foo: "1" },
        } as any);
        await expect(session.removeSessionItem("foo")).resolves.toBeUndefined();
      });
    });

    describe("destroySession", () => {
      it("expires Kinde cookies from the request", async () => {
        mockConfig.cookieDomain = "example.com";
        const res = createPageRes("x=1");
        const session = pageRouterSessionManager(
          {
            cookies: { access_token: "a", id_token: "b", unrelated: "c" },
          } as any,
          res,
        );

        await session.destroySession();

        const header = res.header as string[];
        // keeps Set-Cookie headers already on the response
        expect(header[0]).toBe("x=1");
        expect(header[1]).toMatch(
          /^access_token=; Max-Age=-1; Domain=example.com/,
        );
        expect(header[2]).toMatch(/^id_token=; Max-Age=-1/);
        // non-Kinde cookies are left alone, with no undefined entries
        expect(header).toHaveLength(3);
      });

      it("expires the cookies of a sign-in in progress", async () => {
        const res = createPageRes([]);
        await pageRouterSessionManager(
          {
            cookies: { "ac-state-key": "a", post_login_redirect_url: "b" },
          } as any,
          res,
        ).destroySession();

        const header = res.header as string[];
        expect(header).toHaveLength(2);
        expect(header[0]).toMatch(/^ac-state-key=; Max-Age=-1/);
        expect(header[1]).toMatch(/^post_login_redirect_url=; Max-Age=-1/);
      });

      it("handles array headers and missing response", async () => {
        const res = createPageRes(["x=1"]);
        await pageRouterSessionManager(
          { cookies: { user: "a" } } as any,
          res,
        ).destroySession();
        expect(res.header as string[]).toHaveLength(2);
        expect((res.header as string[])[1]).toMatch(/^user=; Max-Age=-1/);
        expect((res.header as string[])[1]).not.toContain("Domain");

        await expect(
          pageRouterSessionManager({ cookies: {} } as any).destroySession(),
        ).resolves.toBeUndefined();
      });
    });
  });
});
