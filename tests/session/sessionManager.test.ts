import { ServerResponse, type IncomingMessage } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
  appRouterSessionManager,
  pageRouterSessionManager,
} from "../../src/session/sessionManager";

vi.mock("../../src/config/index", () => ({
  config: { cookieDomain: "example.com" },
}));

const requestCookies = {
  refresh_token: "refresh",
  access_token1: "chunk",
  user_prefs: "dark",
  access_token_backup: "keep",
  theme: "dark",
};

describe("destroySession", () => {
  it("expires only Kinde cookies in the App Router", async () => {
    const cookieStore = {
      getAll: () => Object.keys(requestCookies).map((name) => ({ name })),
      set: vi.fn(),
    };

    await appRouterSessionManager(cookieStore).destroySession();

    const expire = expect.objectContaining({
      domain: "example.com",
      maxAge: 0,
      path: "/",
    });
    expect(cookieStore.set.mock.calls).toEqual([
      ["refresh_token", "", expire],
      ["access_token1", "", expire],
    ]);
  });

  it("App Router removeSessionItem expires with cookieDomain (not host-only delete)", async () => {
    const cookieStore = {
      getAll: () => [
        { name: "step_up_acr" },
        { name: "step_up_max_age" },
        { name: "theme" },
      ],
      set: vi.fn(),
      delete: vi.fn(),
    };

    await appRouterSessionManager(cookieStore).removeSessionItem("step_up_acr");

    expect(cookieStore.delete).not.toHaveBeenCalled();
    expect(cookieStore.set).toHaveBeenCalledWith(
      "step_up_acr",
      "",
      expect.objectContaining({
        domain: "example.com",
        maxAge: 0,
        path: "/",
      }),
    );
    expect(cookieStore.set).not.toHaveBeenCalledWith(
      "theme",
      expect.anything(),
      expect.anything(),
    );
  });

  it("Pages Router removeSessionItem expires split cookies with Domain", async () => {
    const req = {
      method: "GET",
      cookies: {
        step_up_acr: "mfa",
        step_up_acr1: "chunk",
        theme: "dark",
      },
    };
    const res = new ServerResponse(req as IncomingMessage);

    await pageRouterSessionManager(req, res).removeSessionItem("step_up_acr");

    const headers = res.getHeader("Set-Cookie") as string[];
    expect(headers.map((value) => value.split(";")[0]).sort()).toEqual([
      "step_up_acr1=",
      "step_up_acr=",
    ]);
    for (const header of headers) {
      expect(header).toContain("Max-Age=-1");
      expect(header).toContain("Domain=example.com");
      expect(header).toContain("Path=/");
    }
  });

  it.each([
    { existing: "theme=dark; Path=/" },
    { existing: ["theme=dark; Path=/", "locale=en; Path=/"] },
  ])(
    "preserves existing Pages Router Set-Cookie headers ($existing)",
    async ({ existing }) => {
      const req = { method: "GET", cookies: requestCookies };
      const res = new ServerResponse(req as IncomingMessage);
      res.setHeader("Set-Cookie", existing);

      await pageRouterSessionManager(req, res).destroySession();

      const headers = res.getHeader("Set-Cookie") as string[];
      const previous = [existing].flat();
      expect(headers.slice(0, previous.length)).toEqual(previous);
      const cleared = headers.slice(previous.length);
      expect(cleared.map((value) => value.split(";")[0])).toEqual([
        "refresh_token=",
        "access_token1=",
      ]);
      for (const header of cleared) {
        expect(header).toContain("Max-Age=-1");
        expect(header).toContain("Domain=example.com");
        expect(header).toContain("Path=/");
      }
    },
  );
});
