import { describe, it, expect } from "vitest";
import { canonicalizeAttemptRoute, toSafeReturnPath } from "./returnPath";

describe("toSafeReturnPath", () => {
  it("accepts relative paths", () => {
    expect(toSafeReturnPath("/payouts?x=1")).toBe("/payouts?x=1");
  });

  it("rejects protocol-relative URLs", () => {
    expect(toSafeReturnPath("//evil.example/payouts")).toBeNull();
  });

  it("rejects backslash open-redirect tricks", () => {
    expect(toSafeReturnPath("/\\evil.example")).toBeNull();
    expect(toSafeReturnPath("/payouts\\..\\evil")).toBeNull();
  });

  it("rejects same-origin absolutes that yield // pathnames", () => {
    expect(
      toSafeReturnPath(
        "https://app.example.com//evil.com",
        "https://app.example.com",
      ),
    ).toBeNull();
  });

  it("rejects tab/newline injection in relative paths", () => {
    expect(toSafeReturnPath("/\t/evil.com")).toBeNull();
    expect(toSafeReturnPath("/\n/evil.com")).toBeNull();
  });

  it("accepts same-origin absolutes", () => {
    expect(
      toSafeReturnPath(
        "https://app.example.com/payouts",
        "https://app.example.com",
      ),
    ).toBe("/payouts");
  });

  it("rejects off-site absolutes", () => {
    expect(
      toSafeReturnPath(
        "https://evil.example/payouts",
        "https://app.example.com",
      ),
    ).toBeNull();
  });
});

describe("canonicalizeAttemptRoute", () => {
  it("keeps non-transient search params", () => {
    expect(canonicalizeAttemptRoute("/a?tab=1&error=x")).toBe("/a?tab=1");
  });

  it("strips state for loop-guard match only (storage should use toSafeReturnPath)", () => {
    expect(canonicalizeAttemptRoute("/orders?state=pending")).toBe("/orders");
    expect(toSafeReturnPath("/orders?state=pending")).toBe(
      "/orders?state=pending",
    );
  });
});
