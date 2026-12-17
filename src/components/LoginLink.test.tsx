import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

// The .jsx sources use the classic JSX runtime without importing React.
(globalThis as any).React = React;

const mockConfig = vi.hoisted(() => ({ apiPath: "/api/auth" }));
const mockRoutes = vi.hoisted(() => ({ login: "login" }));
vi.mock("../config/index", () => ({ config: mockConfig, routes: mockRoutes }));

import { LoginLink } from "./LoginLink";

const hrefOf = (el: HTMLElement) => el.getAttribute("href")!;

describe("LoginLink", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("renders a link to the login route with no params", () => {
    render(<LoginLink>Sign in</LoginLink>);
    const link = screen.getByText("Sign in");
    expect(link.tagName).toBe("A");
    expect(hrefOf(link)).toBe("/api/auth/login");
  });

  it("adds org_code and absolute post_login_redirect_url", () => {
    render(
      <LoginLink orgCode="org_123" postLoginRedirectURL="https://app.test/dash">
        Sign in
      </LoginLink>,
    );
    const url = new URL(hrefOf(screen.getByText("Sign in")), "http://x");
    expect(url.pathname).toBe("/api/auth/login");
    expect(url.searchParams.get("org_code")).toBe("org_123");
    expect(url.searchParams.get("post_login_redirect_url")).toBe(
      "https://app.test/dash",
    );
  });

  it("prefixes relative post_login_redirect_url with window origin", () => {
    render(<LoginLink postLoginRedirectURL="/dashboard">Sign in</LoginLink>);
    const url = new URL(hrefOf(screen.getByText("Sign in")), "http://x");
    expect(url.searchParams.get("post_login_redirect_url")).toBe(
      `${window.location.origin}/dashboard`,
    );
  });

  it("uses KINDE_SITE_URL when window is undefined", () => {
    vi.stubEnv("KINDE_SITE_URL", "https://site.example");
    vi.stubGlobal("window", undefined);
    const el = LoginLink({
      children: "x",
      postLoginRedirectURL: "/after",
    } as any) as React.ReactElement<{ href: string }>;
    const url = new URL(el.props.href, "http://x");
    expect(url.searchParams.get("post_login_redirect_url")).toBe(
      "https://site.example/after",
    );
  });

  it("merges authUrlParams with explicit props taking precedence and forwards anchor props", () => {
    render(
      <LoginLink
        orgCode="org_explicit"
        authUrlParams={{ lang: "en", org_code: "org_param" }}
        className="btn"
        data-testid="login"
      >
        Sign in
      </LoginLink>,
    );
    const link = screen.getByTestId("login");
    expect(link.className).toBe("btn");
    const url = new URL(hrefOf(link), "http://x");
    expect(url.searchParams.get("lang")).toBe("en");
    expect(url.searchParams.getAll("org_code")).toEqual(["org_explicit"]);
  });
});
