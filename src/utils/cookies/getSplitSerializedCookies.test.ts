import { describe, it, expect, vi } from "vitest";

vi.mock("../../config", () => ({ config: { cookieDomain: "example.com" } }));

import { getSplitCookies } from "./getSplitSerializedCookies";
import { MAX_COOKIE_LENGTH, TWENTY_NINE_DAYS } from "../constants";

describe("getSplitCookies", () => {
  it("returns a single cookie for short values", () => {
    const cookies = getSplitCookies("access_token", "short");
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatchObject({ name: "access_token", value: "short" });
    expect(cookies[0].options).toMatchObject({
      maxAge: TWENTY_NINE_DAYS,
      domain: "example.com",
      httpOnly: true,
    });
  });

  it("splits long values into numbered cookies", () => {
    const value = "a".repeat(MAX_COOKIE_LENGTH * 2) + "tail";
    const cookies = getSplitCookies("id_token", value);

    expect(cookies.map((c) => c.name)).toEqual([
      "id_token",
      "id_token1",
      "id_token2",
    ]);
    expect(cookies.map((c) => c.value).join("")).toBe(value);
    expect(cookies[2].value).toBe("tail");
  });
});
