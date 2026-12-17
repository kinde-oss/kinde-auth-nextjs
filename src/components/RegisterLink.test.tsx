import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

// The .jsx sources use the classic JSX runtime without importing React.
(globalThis as any).React = React;

const mockConfig = vi.hoisted(() => ({ apiPath: "/api/auth" }));
const mockRoutes = vi.hoisted(() => ({ register: "register" }));
vi.mock("../config/index", () => ({ config: mockConfig, routes: mockRoutes }));

import { RegisterLink } from "./RegisterLink";

describe("RegisterLink", () => {
  afterEach(cleanup);

  it("renders the register route with an empty query", () => {
    render(<RegisterLink>Sign up</RegisterLink>);
    expect(screen.getByText("Sign up").getAttribute("href")).toBe(
      "/api/auth/register",
    );
  });

  it("adds org_code, post_login_redirect_url (unchanged) and authUrlParams", () => {
    render(
      <RegisterLink
        orgCode="org_1"
        postLoginRedirectURL="/welcome"
        authUrlParams={{ is_create_org: "true", org_code: "ignored" }}
        id="reg"
      >
        Sign up
      </RegisterLink>,
    );
    const link = screen.getByText("Sign up");
    expect(link.id).toBe("reg");
    const url = new URL(link.getAttribute("href")!, "http://x");
    expect(url.pathname).toBe("/api/auth/register");
    expect(url.searchParams.getAll("org_code")).toEqual(["org_1"]);
    expect(url.searchParams.get("post_login_redirect_url")).toBe("/welcome");
    expect(url.searchParams.get("is_create_org")).toBe("true");
  });
});
