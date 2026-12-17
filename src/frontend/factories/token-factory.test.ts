import { describe, it, expect } from "vitest";
import {
  getClaimFactory,
  getNextTypedAccessTokenFactory,
  getNextTypedIdTokenFactory,
  getRawAccessTokenFactory,
  getRawIdTokenFactory,
} from "./token-factory";

const accessToken = { aud: ["api"], org_code: "org_1" } as any;
const idToken = { email: "a@b.c" } as any;

describe("token factories", () => {
  it("getClaim reads from the access token by default", () => {
    const getClaim = getClaimFactory(accessToken, idToken);
    expect(getClaim("aud")).toEqual({ name: "aud", value: ["api"] });
    expect(getClaim("missing")).toEqual({ name: "missing", value: undefined });
  });

  it("getClaim reads from the id token when requested", () => {
    const getClaim = getClaimFactory(accessToken, idToken);
    expect(getClaim("email", "id_token")).toEqual({
      name: "email",
      value: "a@b.c",
    });
  });

  it("getClaim returns null when the token is absent", () => {
    const getClaim = getClaimFactory(null as any, null as any);
    expect(getClaim("aud")).toBeNull();
    expect(getClaim("email", "id_token")).toBeNull();
  });

  it("token getters return what they were constructed with", () => {
    expect(getNextTypedAccessTokenFactory(accessToken)()).toBe(accessToken);
    expect(getNextTypedIdTokenFactory(idToken)()).toBe(idToken);
    expect(getRawAccessTokenFactory("raw.at")()).toBe("raw.at");
    expect(getRawIdTokenFactory("raw.id")()).toBe("raw.id");
  });
});
