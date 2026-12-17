import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

const mockConfig = vi.hoisted(() => ({ apiPath: "/api/auth" }));
const mockRoutes = vi.hoisted(() => ({ portal: "account" }));
vi.mock("../config/index", () => ({ config: mockConfig, routes: mockRoutes }));

import { PortalLink } from "./PortalLink";
import * as components from "./index";

describe("PortalLink", () => {
  afterEach(cleanup);

  it("links to the portal route without params", () => {
    render(<PortalLink>Portal</PortalLink>);
    expect(screen.getByText("Portal").getAttribute("href")).toBe(
      "/api/auth/account",
    );
  });

  it("encodes subNav and returnUrl and forwards props", () => {
    render(
      <PortalLink
        subNav={"profile" as any}
        returnUrl="https://app.test/back"
        target="_blank"
      >
        Portal
      </PortalLink>,
    );
    const link = screen.getByText("Portal");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("href")).toBe(
      "/api/auth/account?subNav=profile&returnUrl=https%3A%2F%2Fapp.test%2Fback",
    );
  });

  it("only includes returnUrl when subNav is omitted", () => {
    render(<PortalLink returnUrl="/x">Portal</PortalLink>);
    expect(screen.getByText("Portal").getAttribute("href")).toBe(
      "/api/auth/account?returnUrl=%2Fx",
    );
  });

  it("is re-exported from the components barrel", () => {
    expect(components.PortalLink).toBe(PortalLink);
    expect(Object.keys(components).sort()).toEqual([
      "CreateOrgLink",
      "LoginLink",
      "LogoutLink",
      "PortalLink",
      "RegisterLink",
    ]);
  });
});
