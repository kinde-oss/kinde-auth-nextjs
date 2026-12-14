import { describe, it, expect, vi } from "vitest";
import {
  readPendingSessionCookie,
  readSessionTokenAfterExchange,
} from "./pendingCookies";

describe("readPendingSessionCookie", () => {
  it("reads a single Set-Cookie value", () => {
    expect(
      readPendingSessionCookie(
        "access_token=abc.def; Path=/; HttpOnly",
        "access_token",
      ),
    ).toBe("abc.def");
  });

  it("reassembles chunked cookies and prefers the latest write", () => {
    const headers = [
      "access_token=old; Path=/",
      "access_token=part0; Path=/",
      "access_token1=part1; Path=/",
    ];
    expect(readPendingSessionCookie(headers, "access_token")).toBe(
      "part0part1",
    );
  });

  it("returns undefined when the cookie was not written", () => {
    expect(
      readPendingSessionCookie("refresh_token=x; Path=/", "access_token"),
    ).toBeUndefined();
  });

  it("returns empty string when cleared", () => {
    expect(
      readPendingSessionCookie(
        "access_token=; Path=/; Max-Age=0",
        "access_token",
      ),
    ).toBe("");
  });
});

describe("readSessionTokenAfterExchange", () => {
  it("prefers pending Set-Cookie over stale sessionManager values", async () => {
    const session = {
      getSessionItem: vi.fn(async () => "stale.token"),
    };
    const pagesRes = {
      getHeader: (name: string) =>
        name === "Set-Cookie"
          ? ["access_token=fresh.token; Path=/; HttpOnly"]
          : undefined,
    };

    await expect(
      readSessionTokenAfterExchange(session, "access_token", pagesRes),
    ).resolves.toBe("fresh.token");
    expect(session.getSessionItem).not.toHaveBeenCalled();
  });

  it("falls back to sessionManager when there is no Pages response", async () => {
    const session = {
      getSessionItem: vi.fn(async () => "app.router.token"),
    };
    await expect(
      readSessionTokenAfterExchange(session, "id_token", null),
    ).resolves.toBe("app.router.token");
  });
});
