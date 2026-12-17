import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

// The .jsx sources use the classic JSX runtime without importing React.
(globalThis as any).React = React;

const mockConfig = vi.hoisted(() => ({ apiPath: "/api/auth" }));
const mockRoutes = vi.hoisted(() => ({ logout: "logout" }));
vi.mock("../config/index", () => ({ config: mockConfig, routes: mockRoutes }));

import { LogoutLink } from "./LogoutLink";

describe("LogoutLink", () => {
  afterEach(cleanup);

  it("links to the logout route without a redirect", () => {
    render(<LogoutLink>Log out</LogoutLink>);
    expect(screen.getByText("Log out").getAttribute("href")).toBe(
      "/api/auth/logout",
    );
  });

  it("appends post_logout_redirect_url and forwards props", () => {
    render(
      <LogoutLink postLogoutRedirectURL="https://app.test/bye" title="t">
        Log out
      </LogoutLink>,
    );
    const link = screen.getByText("Log out");
    expect(link.getAttribute("title")).toBe("t");
    expect(link.getAttribute("href")).toBe(
      "/api/auth/logout?post_logout_redirect_url=https://app.test/bye",
    );
  });
});
