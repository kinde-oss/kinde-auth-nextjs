import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const kindeMock = vi.hoisted(() => ({
  isAuthenticated: vi.fn(),
  getPermission: vi.fn(),
  getPermissions: vi.fn(),
  getRoles: vi.fn(),
}));

const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { url });
  }),
);

vi.mock("../session/index", () => ({
  getKindeServerSession: () => kindeMock,
}));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("../config", () => ({ routes: { login: "login" } }));

import { protectPage, protectApi } from "./protect";

const SITE = "https://app.example.com";
const Page = vi.fn((props: any) => ({ rendered: props }));

const expectRedirect = async (p: Promise<unknown>) => {
  await expect(p).rejects.toThrow("NEXT_REDIRECT");
  return new URL(redirectMock.mock.calls[0][0]);
};

describe("protectPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("KINDE_SITE_URL", SITE);
    kindeMock.isAuthenticated.mockResolvedValue(true);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("renders the page when authenticated with no requirements", async () => {
    const result = await protectPage(Page)({ a: 1 });
    expect(result).toEqual({ rendered: { a: 1 } });
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("redirects to login when not authenticated", async () => {
    kindeMock.isAuthenticated.mockResolvedValue(false);
    const url = await expectRedirect(protectPage(Page)({}));
    expect(url.toString()).toBe(`${SITE}/api/auth/login?`);
    expect(Page).not.toHaveBeenCalled();
  });

  it("includes org_code and expands a relative postLoginRedirectURL", async () => {
    kindeMock.isAuthenticated.mockResolvedValue(false);
    const url = await expectRedirect(
      protectPage(Page, {
        postLoginRedirectURL: "/dashboard",
        orgCode: "org_1",
      })({}),
    );
    expect(url.origin + url.pathname).toBe(`${SITE}/api/auth/login`);
    expect(url.searchParams.get("org_code")).toBe("org_1");
    expect(url.searchParams.get("post_login_redirect_url")).toBe(
      `${SITE}/dashboard`,
    );
  });

  it("keeps an absolute postLoginRedirectURL as-is", async () => {
    kindeMock.isAuthenticated.mockResolvedValue(false);
    const url = await expectRedirect(
      protectPage(Page, { postLoginRedirectURL: "https://other.com/x" })({}),
    );
    expect(url.searchParams.get("post_login_redirect_url")).toBe(
      "https://other.com/x",
    );
  });

  it("throws on invalid postLoginRedirectURL", async () => {
    kindeMock.isAuthenticated.mockResolvedValue(false);
    await expect(
      protectPage(Page, { postLoginRedirectURL: "not a url" })({}),
    ).rejects.toThrow("Invalid postLoginRedirectURL: not a url");
  });

  it("throws TypeError for non-string postLoginRedirectURL", async () => {
    kindeMock.isAuthenticated.mockResolvedValue(false);
    await expect(
      protectPage(Page, { postLoginRedirectURL: 123 as any })({}),
    ).rejects.toThrow(TypeError);
  });

  it("throws TypeError for non-string orgCode", async () => {
    kindeMock.isAuthenticated.mockResolvedValue(false);
    await expect(protectPage(Page, { orgCode: 5 as any })({})).rejects.toThrow(
      "orgCode must be a string",
    );
  });

  it("throws when KINDE_SITE_URL is not configured", async () => {
    vi.stubEnv("KINDE_SITE_URL", "");
    kindeMock.isAuthenticated.mockResolvedValue(false);
    await expect(protectPage(Page)({})).rejects.toThrow(
      "KINDE_SITE_URL environment variable is not configured",
    );
  });

  describe("roles", () => {
    it("renders when the user has one of the roles", async () => {
      kindeMock.getRoles.mockResolvedValue([{ name: "admin" }]);
      await protectPage(Page, { roles: ["user", "admin"] })({});
      expect(Page).toHaveBeenCalled();
    });

    it("redirects when the user lacks the roles", async () => {
      kindeMock.getRoles.mockResolvedValue([{ name: "user" }]);
      await expectRedirect(protectPage(Page, { roles: ["admin"] })({}));
      expect(Page).not.toHaveBeenCalled();
    });

    it("redirects when roles are null", async () => {
      kindeMock.getRoles.mockResolvedValue(null);
      await expectRedirect(protectPage(Page, { roles: ["admin"] })({}));
    });
  });

  describe("permissions", () => {
    it("checks a single string permission", async () => {
      kindeMock.getPermission.mockResolvedValue({ isGranted: true });
      await protectPage(Page, { permissions: "read" })({});
      expect(kindeMock.getPermission).toHaveBeenCalledWith("read");
      expect(Page).toHaveBeenCalled();
    });

    it("redirects when a single permission is missing", async () => {
      kindeMock.getPermission.mockResolvedValue(null);
      await expectRedirect(protectPage(Page, { permissions: "read" })({}));
    });

    it("renders when any of an array of permissions is present", async () => {
      kindeMock.getPermissions.mockResolvedValue({
        permissions: ["write"],
        orgCode: "org_1",
      });
      await protectPage(Page, { permissions: ["read", "write"] })({});
      expect(Page).toHaveBeenCalled();
    });

    it("redirects when a single permission is present but not granted", async () => {
      kindeMock.getPermission.mockResolvedValue({ isGranted: false });
      await expectRedirect(protectPage(Page, { permissions: "read" })({}));
      expect(Page).not.toHaveBeenCalled();
    });

    it("redirects when getPermissions resolves to null", async () => {
      kindeMock.getPermissions.mockResolvedValue(null);
      await expectRedirect(protectPage(Page, { permissions: ["read"] })({}));
    });

    it("does not treat a bare permissions array as granted", async () => {
      // getPermissions returns { permissions, orgCode }, not a bare array
      kindeMock.getPermissions.mockResolvedValue(["read"]);
      await expectRedirect(protectPage(Page, { permissions: ["read"] })({}));
    });

    it("redirects when none of the array permissions are present", async () => {
      kindeMock.getPermissions.mockResolvedValue({
        permissions: ["other"],
        orgCode: null,
      });
      await expectRedirect(
        protectPage(Page, { permissions: ["read", "write"] })({}),
      );
    });
  });
});

describe("protectApi", () => {
  const handler = vi.fn(async () => new Response("ok"));

  beforeEach(() => {
    vi.clearAllMocks();
    kindeMock.isAuthenticated.mockResolvedValue(true);
  });

  const body = async (res: any) => res.json();

  it("calls the handler when authenticated", async () => {
    const req = new Request("https://x.test");
    const res = await protectApi(handler, {})(req);
    expect(handler).toHaveBeenCalledWith(req);
    expect(await (res as Response).text()).toBe("ok");
  });

  it("returns 401 when not authenticated", async () => {
    kindeMock.isAuthenticated.mockResolvedValue(false);
    const res = await protectApi(handler, {})(new Request("https://x.test"));
    expect(await body(res)).toEqual({
      statusCode: 401,
      message: "Unauthorized",
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns 401 when roles are null", async () => {
    kindeMock.getRoles.mockResolvedValue(null);
    const res = await protectApi(handler, { roles: ["admin"] })({});
    expect(await body(res)).toEqual({
      statusCode: 401,
      message: "Unauthorized",
    });
  });

  it("returns 401 when the role is missing", async () => {
    kindeMock.getRoles.mockResolvedValue([{ name: "user" }]);
    const res = await protectApi(handler, { roles: ["admin"] })({});
    expect(await body(res)).toEqual({
      statusCode: 401,
      message: "Unauthorized",
    });
  });

  it("passes when the role is present", async () => {
    kindeMock.getRoles.mockResolvedValue([{ name: "admin" }]);
    await protectApi(handler, { roles: ["admin"] })({});
    expect(handler).toHaveBeenCalled();
  });

  it("returns 403 when a string permission is missing", async () => {
    kindeMock.getPermission.mockResolvedValue(null);
    const res = await protectApi(handler, { permissions: "read" })({});
    expect(await body(res)).toEqual({ statusCode: 403, message: "Forbidden" });
  });

  it("passes when a string permission is granted", async () => {
    kindeMock.getPermission.mockResolvedValue({ isGranted: true });
    await protectApi(handler, { permissions: "read" })({});
    expect(handler).toHaveBeenCalled();
  });

  it("returns 403 when none of array permissions are present", async () => {
    kindeMock.getPermissions.mockResolvedValue({
      permissions: ["x"],
      orgCode: null,
    });
    const res = await protectApi(handler, { permissions: ["read"] })({});
    expect(await body(res)).toEqual({ statusCode: 403, message: "Forbidden" });
  });

  it("passes when an array permission is present", async () => {
    kindeMock.getPermissions.mockResolvedValue({
      permissions: ["read"],
      orgCode: null,
    });
    await protectApi(handler, { permissions: ["read"] })({});
    expect(handler).toHaveBeenCalled();
  });

  it("returns 403 when a string permission is not granted", async () => {
    kindeMock.getPermission.mockResolvedValue({ isGranted: false });
    const res = await protectApi(handler, { permissions: "read" })({});
    expect(await body(res)).toEqual({ statusCode: 403, message: "Forbidden" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("returns 403 when getPermissions resolves to null", async () => {
    kindeMock.getPermissions.mockResolvedValue(null);
    const res = await protectApi(handler, { permissions: ["read"] })({});
    expect(await body(res)).toEqual({ statusCode: 403, message: "Forbidden" });
  });

  it("returns null and logs when a check throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    kindeMock.isAuthenticated.mockRejectedValue(new Error("boom"));
    const res = await protectApi(handler, {})({});
    expect(res).toBeNull();
    expect(err).toHaveBeenCalledWith(
      "Error protecting page",
      expect.any(Error),
    );
    err.mockRestore();
  });
});
