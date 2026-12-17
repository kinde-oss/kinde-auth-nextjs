import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import React from "react";

// The .jsx sources use the classic JSX runtime without importing React.
(globalThis as any).React = React;

const mockConfig = vi.hoisted(() => ({ apiPath: "/api/auth" }));
const mockRoutes = vi.hoisted(() => ({ createOrg: "create_org" }));
vi.mock("../config/index", () => ({ config: mockConfig, routes: mockRoutes }));

import { CreateOrgLink } from "./CreateOrgLink";

describe("CreateOrgLink", () => {
  afterEach(cleanup);

  it("links to the create org route without org name", () => {
    render(<CreateOrgLink>Create</CreateOrgLink>);
    expect(screen.getByText("Create").getAttribute("href")).toBe(
      "/api/auth/create_org",
    );
  });

  it("appends org_name and forwards props", () => {
    render(
      <CreateOrgLink orgName="Acme" className="c">
        Create
      </CreateOrgLink>,
    );
    const link = screen.getByText("Create");
    expect(link.className).toBe("c");
    expect(link.getAttribute("href")).toBe(
      "/api/auth/create_org?org_name=Acme",
    );
  });
});
