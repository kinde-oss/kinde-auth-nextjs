import { describe, it, expect } from "vitest";
import * as entry from "./index";

describe("package entry", () => {
  it("re-exports the public client API", () => {
    for (const name of [
      "KindeProvider",
      "useKindeAuth",
      "useKindeBrowserClient",
      "LoginLink",
      "CreateOrgLink",
      "LogoutLink",
      "RegisterLink",
    ]) {
      expect(entry[name as keyof typeof entry], name).toBeDefined();
    }
  });
});
