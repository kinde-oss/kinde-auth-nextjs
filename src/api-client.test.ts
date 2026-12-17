import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  issuerURL: "https://issuer.example.com",
  clientID: "cid" as string | undefined,
  clientSecret: "secret" as string | undefined,
}));

const m = vi.hoisted(() => {
  const store = { removeSessionItem: vi.fn(async () => {}) };
  const make = (name: string) =>
    class {
      static apiName = name;
      cfg: unknown;
      constructor(cfg: unknown) {
        this.cfg = cfg;
      }
    };
  return {
    store,
    sessionManager: vi.fn(async () => store),
    Configuration: class {
      opts: unknown;
      constructor(opts: unknown) {
        this.opts = opts;
      }
    },
    make,
  };
});

vi.mock("./config/index", () => ({ config: mockConfig }));
vi.mock("./session/sessionManager", () => ({
  sessionManager: m.sessionManager,
}));
vi.mock("@kinde-oss/kinde-typescript-sdk", () => ({
  Configuration: m.Configuration,
  APIsApi: m.make("APIsApi"),
  ApplicationsApi: m.make("ApplicationsApi"),
  BusinessApi: m.make("BusinessApi"),
  CallbacksApi: m.make("CallbacksApi"),
  ConnectedAppsApi: m.make("ConnectedAppsApi"),
  EnvironmentsApi: m.make("EnvironmentsApi"),
  FeatureFlagsApi: m.make("FeatureFlagsApi"),
  IndustriesApi: m.make("IndustriesApi"),
  OAuthApi: m.make("OAuthApi"),
  OrganizationsApi: m.make("OrganizationsApi"),
  PermissionsApi: m.make("PermissionsApi"),
  RolesApi: m.make("RolesApi"),
  SubscribersApi: m.make("SubscribersApi"),
  TimezonesApi: m.make("TimezonesApi"),
  UsersApi: m.make("UsersApi"),
}));

import { createKindeManagementAPIClient } from "./api-client";

describe("createKindeManagementAPIClient", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.clientID = "cid";
    mockConfig.clientSecret = "secret";
    fetchMock.mockResolvedValue({
      json: async () => ({ access_token: "mgmt-token" }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("fetches a client-credentials token and builds all API clients", async () => {
    const req = { r: 1 };
    const res = { s: 1 };
    const client = await createKindeManagementAPIClient(req, res);

    expect(m.sessionManager).toHaveBeenCalledWith(req, res);
    expect(m.store.removeSessionItem).toHaveBeenCalledWith(
      "kinde_api_access_token",
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://issuer.example.com/oauth2/token");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/x-www-form-urlencoded",
    });
    expect(Object.fromEntries(init.body)).toEqual({
      grant_type: "client_credentials",
      client_id: "cid",
      client_secret: "secret",
      audience: "https://issuer.example.com/api",
    });

    expect(Object.keys(client).sort()).toEqual(
      [
        "usersApi",
        "oauthApi",
        "subscribersApi",
        "organizationsApi",
        "connectedAppsApi",
        "featureFlagsApi",
        "environmentsApi",
        "permissionsApi",
        "rolesApi",
        "businessApi",
        "industriesApi",
        "timezonesApi",
        "applicationsApi",
        "callbacksApi",
        "apisApi",
      ].sort(),
    );
    expect((client.usersApi.constructor as any).apiName).toBe("UsersApi");
    expect((client.apisApi.constructor as any).apiName).toBe("APIsApi");
    const cfg = (client.usersApi as any).cfg;
    expect(cfg).toBe((client.rolesApi as any).cfg);
    expect(cfg.opts).toEqual({
      basePath: "https://issuer.example.com",
      accessToken: "mgmt-token",
      headers: { Accept: "application/json" },
    });
  });

  it("sends empty credentials when client id/secret are unset", async () => {
    mockConfig.clientID = undefined;
    mockConfig.clientSecret = undefined;
    await createKindeManagementAPIClient();
    const body = Object.fromEntries(fetchMock.mock.calls[0][1].body);
    expect(body.client_id).toBe("");
    expect(body.client_secret).toBe("");
  });
});
