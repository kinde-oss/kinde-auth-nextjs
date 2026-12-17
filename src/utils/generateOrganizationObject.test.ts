import { describe, it, expect } from "vitest";
import { generateOrganizationObject } from "./generateOrganizationObject";

describe("generateOrganizationObject", () => {
  it("returns null when there is no org code", () => {
    expect(generateOrganizationObject({} as any, {} as any)).toBeNull();
  });

  it("maps typed properties and legacy keys from standard claims", () => {
    const result = generateOrganizationObject(
      {
        organization_properties: {
          kp_org_city: { t: "s", v: "Sydney" },
          is_vip: { t: "b", v: true },
        },
      } as any,
      {
        org_code: "org_1",
        org_name: "Acme",
        organization_properties: {
          seats: { t: "i", v: 10 },
          kp_org_postcode: { v: "2000" },
        },
      } as any,
    );

    expect(result).toEqual({
      orgCode: "org_1",
      orgName: "Acme",
      properties: {
        city: "Sydney",
        postcode: "2000",
        kp_org_city: "Sydney",
        kp_org_postcode: "2000",
        is_vip: true,
        seats: 10,
      },
    });
  });

  it("falls back to hasura claims", () => {
    const result = generateOrganizationObject(
      {
        "x-hasura-organization_properties": {
          kp_org_industry: { t: "s", v: "Software" },
        },
      } as any,
      {
        "x-hasura-org-code": "org_h",
        "x-hasura-org-name": "Hasura Org",
        "x-hasura-organization_properties": {
          kp_org_state_region: { t: "s", v: "NSW" },
        },
      } as any,
    );

    expect(result).toEqual({
      orgCode: "org_h",
      orgName: "Hasura Org",
      properties: {
        industry: "Software",
        state_region: "NSW",
        kp_org_industry: "Software",
        kp_org_state_region: "NSW",
      },
    });
  });

  it("access token properties override id token properties", () => {
    const result = generateOrganizationObject(
      { organization_properties: { k: { t: "s", v: "id" } } } as any,
      {
        org_code: "org_1",
        organization_properties: { k: { t: "s", v: "access" } },
      } as any,
    );
    expect(result?.properties).toEqual({ k: "access" });
    expect(result?.orgName).toBeUndefined();
  });

  it("returns empty properties when no token has any", () => {
    const result = generateOrganizationObject(
      {} as any,
      {
        org_code: "org_1",
      } as any,
    );
    expect(result).toEqual({
      orgCode: "org_1",
      orgName: undefined,
      properties: {},
    });
  });
});
