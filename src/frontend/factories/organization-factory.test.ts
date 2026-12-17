import { describe, it, expect } from "vitest";
import { getOrganizationFactory } from "./organization-factory";

describe("getOrganizationFactory", () => {
  it("returns null if either token is missing", () => {
    expect(getOrganizationFactory(null, { org_code: "x" } as any)()).toBeNull();
    expect(getOrganizationFactory({} as any, null)()).toBeNull();
  });

  it("builds an organization object from the tokens", () => {
    const org = getOrganizationFactory(
      {
        organization_properties: { kp_org_city: { t: "s", v: "Sydney" } },
      } as any,
      { org_code: "org_1", org_name: "Acme" } as any,
    )();
    expect(org).toEqual({
      orgCode: "org_1",
      orgName: "Acme",
      properties: { city: "Sydney", kp_org_city: "Sydney" },
    });
  });
});
