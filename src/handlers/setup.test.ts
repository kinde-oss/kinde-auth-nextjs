import { describe, it, expect, vi, beforeEach } from "vitest";

const mockConfig = vi.hoisted(() => ({
  isDebugMode: false,
  clientID: "client-id",
  issuerURL: "https://issuer.example.com",
  redirectURL: "https://app.example.com",
}));

const mocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  getIdToken: vi.fn(),
  sessionManager: vi.fn(),
  refreshTokensSingleFlight: vi.fn(),
  shouldClearSessionForRefreshError: vi.fn(),
  isTokenExpired: vi.fn(),
  jwtDecoder: vi.fn(),
  generateUserObject: vi.fn(),
}));

vi.mock("../config/index", () => ({ config: mockConfig }));
vi.mock("../utils/getAccessToken", () => ({
  getAccessToken: mocks.getAccessToken,
}));
vi.mock("../utils/getIdToken", () => ({ getIdToken: mocks.getIdToken }));
vi.mock("../session/sessionManager", () => ({
  sessionManager: mocks.sessionManager,
}));
vi.mock("../utils/refreshTokensSingleFlight", () => ({
  refreshTokensSingleFlight: mocks.refreshTokensSingleFlight,
}));
vi.mock("../utils/staleRefreshTokenGuard", () => ({
  shouldClearSessionForRefreshError: mocks.shouldClearSessionForRefreshError,
}));
vi.mock("../utils/jwt/validation", () => ({
  isTokenExpired: mocks.isTokenExpired,
}));
vi.mock("@kinde/jwt-decoder", () => ({ jwtDecoder: mocks.jwtDecoder }));
vi.mock("../utils/generateUserObject", () => ({
  generateUserObject: mocks.generateUserObject,
}));

import { setup } from "./setup";

const env = {
  clientId: "client-id",
  issuerUrl: "https://issuer.example.com",
  redirectUrl: "https://app.example.com",
};

const accessTokenDecoded = {
  permissions: ["read"],
  org_code: "org_1",
  feature_flags: { f: { t: "b", v: true } },
  org_name: "Org One",
  organization_properties: {
    kp_org_city: { v: "City" },
    kp_org_industry: { v: "Tech" },
    kp_org_postcode: { v: "1234" },
    kp_org_state_region: { v: "State" },
    kp_org_street_address: { v: "1 St" },
    kp_org_street_address_2: { v: "Unit 2" },
  },
};
const idTokenDecoded = {
  org_codes: ["org_1", "org_2"],
  organizations: [
    { id: "org_1", name: "Org One" },
    { id: "org_2", name: "Org Two" },
  ],
};

const createRouterClient = () =>
  ({
    req: { id: "req" },
    res: { id: "res" },
    json: vi.fn((data: unknown, init?: unknown) => ({ data, init })),
  }) as any;

const decodeByToken = (map: Record<string, unknown>) =>
  mocks.jwtDecoder.mockImplementation((t: string) => {
    const v = map[t];
    if (v instanceof Error) throw v;
    return v;
  });

describe("setup handler", () => {
  let session: {
    getSessionItem: ReturnType<typeof vi.fn>;
    destroySession: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.isDebugMode = false;
    session = {
      getSessionItem: vi.fn(async () => "rt"),
      destroySession: vi.fn(async () => {}),
    };
    mocks.shouldClearSessionForRefreshError.mockResolvedValue(false);
    mocks.getAccessToken.mockResolvedValue("at");
    mocks.getIdToken.mockResolvedValue("it");
    mocks.sessionManager.mockResolvedValue(session);
    mocks.isTokenExpired.mockReturnValue(false);
    mocks.generateUserObject.mockReturnValue({ id: "user_1" });
    decodeByToken({ at: accessTokenDecoded, it: idTokenDecoded });
  });

  it("returns NOT_LOGGED_IN when there is no access token", async () => {
    mocks.getAccessToken.mockResolvedValue(null);
    const client = createRouterClient();
    await setup(client);
    expect(client.json).toHaveBeenCalledWith(
      { message: "NOT_LOGGED_IN", env },
      { status: 401 },
    );
    expect(mocks.sessionManager).not.toHaveBeenCalled();
  });

  it("returns NOT_LOGGED_IN when there is no id token (debug logs)", async () => {
    mockConfig.isDebugMode = true;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    mocks.getIdToken.mockResolvedValue(undefined);
    const client = createRouterClient();
    await setup(client);
    expect(client.json.mock.calls[0][0].message).toBe("NOT_LOGGED_IN");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("returns the full OK payload for valid tokens", async () => {
    const client = createRouterClient();
    await setup(client);

    expect(mocks.getAccessToken).toHaveBeenCalledWith(client.req);
    expect(mocks.sessionManager).toHaveBeenCalledWith(client.req, client.res);
    expect(mocks.isTokenExpired).toHaveBeenCalledWith("at", 20);
    expect(mocks.refreshTokensSingleFlight).not.toHaveBeenCalled();
    expect(mocks.generateUserObject).toHaveBeenCalledWith(
      idTokenDecoded,
      accessTokenDecoded,
    );
    expect(client.json).toHaveBeenCalledTimes(1);
    expect(client.json.mock.calls[0][1]).toBeUndefined();
    expect(client.json.mock.calls[0][0]).toEqual({
      accessToken: accessTokenDecoded,
      accessTokenEncoded: "at",
      accessTokenRaw: "at",
      idToken: idTokenDecoded,
      idTokenRaw: "it",
      idTokenEncoded: "it",
      user: { id: "user_1" },
      permissions: { permissions: ["read"], orgCode: "org_1" },
      needsRefresh: false,
      message: "OK",
      organization: {
        orgCode: "org_1",
        orgName: "Org One",
        properties: {
          city: "City",
          industry: "Tech",
          postcode: "1234",
          state_region: "State",
          street_address: "1 St",
          street_address_2: "Unit 2",
        },
      },
      featureFlags: accessTokenDecoded.feature_flags,
      userOrganizations: {
        orgCodes: ["org_1", "org_2"],
        orgs: [
          { code: "org_1", name: "Org One" },
          { code: "org_2", name: "Org Two" },
        ],
      },
      env,
    });
  });

  it("handles missing optional org properties and organizations", async () => {
    decodeByToken({
      at: { permissions: [] },
      it: { organizations: [null] },
    });
    const client = createRouterClient();
    await setup(client);
    const payload = client.json.mock.calls[0][0];
    expect(payload.message).toBe("OK");
    expect(payload.organization.properties).toEqual({
      city: undefined,
      industry: undefined,
      postcode: undefined,
      state_region: undefined,
      street_address: undefined,
      street_address_2: undefined,
    });
    expect(payload.userOrganizations.orgs).toEqual([
      { code: undefined, name: undefined },
    ]);
  });

  it("refreshes expired tokens and uses the new ones", async () => {
    mockConfig.isDebugMode = true;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    mocks.isTokenExpired.mockReturnValue(true);
    mocks.refreshTokensSingleFlight.mockResolvedValue({
      access_token: "at2",
      id_token: "it2",
    });
    decodeByToken({ at2: accessTokenDecoded, it2: idTokenDecoded });
    const client = createRouterClient();
    await setup(client);
    expect(mocks.refreshTokensSingleFlight).toHaveBeenCalledTimes(1);
    expect(mocks.refreshTokensSingleFlight).toHaveBeenCalledWith(session, true);
    const payload = client.json.mock.calls[0][0];
    expect(payload.message).toBe("OK");
    expect(payload.accessTokenEncoded).toBe("at2");
    expect(payload.idTokenEncoded).toBe("it2");
    log.mockRestore();
  });

  describe("refresh failures", () => {
    const expired = new Set(["at"]);
    beforeEach(() => {
      mocks.isTokenExpired.mockImplementation((t: string) => expired.has(t));
    });

    it.each([
      [new Error("refresh boom"), "refresh boom"],
      ["string failure", "string failure"],
    ])(
      "returns REFRESH_FAILED (401) when refresh throws %s",
      async (err, msg) => {
        mocks.refreshTokensSingleFlight.mockRejectedValue(err);
        const client = createRouterClient();
        await setup(client);
        expect(client.json).toHaveBeenCalledWith(
          { message: "REFRESH_FAILED", error: msg, env },
          { status: 401 },
        );
        // non-transient failures are not retried
        expect(mocks.refreshTokensSingleFlight).toHaveBeenCalledTimes(1);
        expect(mocks.shouldClearSessionForRefreshError).toHaveBeenCalledWith(
          session,
          err,
          "rt",
        );
        expect(session.destroySession).not.toHaveBeenCalled();
      },
    );

    it("passes a null failed token when the stored refresh token is not a string", async () => {
      session.getSessionItem.mockResolvedValue(undefined);
      const err = new Error("x");
      mocks.refreshTokensSingleFlight.mockRejectedValue(err);
      await setup(createRouterClient());
      expect(session.getSessionItem).toHaveBeenCalledWith("refresh_token");
      expect(mocks.shouldClearSessionForRefreshError).toHaveBeenCalledWith(
        session,
        err,
        null,
      );
    });

    it("returns REFRESH_IN_PROGRESS_OR_STALE for a first-chance stale error", async () => {
      const err = { errorCode: "STALE_REFRESH_TOKEN" };
      mocks.refreshTokensSingleFlight.mockRejectedValue(err);
      const client = createRouterClient();
      await setup(client);
      expect(client.json).toHaveBeenCalledWith(
        { message: "REFRESH_IN_PROGRESS_OR_STALE", error: err, env },
        { status: 401 },
      );
      expect(mocks.refreshTokensSingleFlight).toHaveBeenCalledTimes(1);
      expect(session.destroySession).not.toHaveBeenCalled();
    });

    it("returns REFRESH_FAILED and destroys the session when the stale error is terminal", async () => {
      const err = Object.assign(new Error("stale"), {
        errorCode: "STALE_REFRESH_TOKEN",
      });
      mocks.refreshTokensSingleFlight.mockRejectedValue(err);
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);
      const client = createRouterClient();
      await setup(client);
      expect(client.json.mock.calls[0][0].message).toBe("REFRESH_FAILED");
      expect(client.json.mock.calls[0][1]).toEqual({ status: 401 });
      expect(session.destroySession).toHaveBeenCalledTimes(1);
    });

    it("does not destroy the session again for a plain OAuth Error", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(new Error("oauth"));
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);
      const client = createRouterClient();
      await setup(client);
      expect(client.json.mock.calls[0][0].message).toBe("REFRESH_FAILED");
      expect(session.destroySession).not.toHaveBeenCalled();
    });

    it("swallows destroySession failures", async () => {
      session.destroySession.mockRejectedValue(new Error("destroy fail"));
      mocks.refreshTokensSingleFlight.mockRejectedValue({
        errorCode: "FAILED_TOKENS_REFRESH_ATTEMPT",
      });
      mocks.shouldClearSessionForRefreshError.mockResolvedValue(true);
      const client = createRouterClient();
      await setup(client);
      expect(session.destroySession).toHaveBeenCalled();
      expect(client.json.mock.calls[0][0].message).toBe("REFRESH_FAILED");
    });

    it("uses fresh cookies written by a concurrent refresh winner", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(new Error("lost race"));
      mocks.getAccessToken
        .mockResolvedValueOnce("at")
        .mockResolvedValueOnce("at3");
      mocks.getIdToken.mockResolvedValueOnce("it").mockResolvedValueOnce("it3");
      decodeByToken({ at3: accessTokenDecoded, it3: idTokenDecoded });
      const client = createRouterClient();
      await setup(client);
      const payload = client.json.mock.calls[0][0];
      expect(payload.message).toBe("OK");
      expect(payload.accessTokenEncoded).toBe("at3");
      expect(payload.idTokenEncoded).toBe("it3");
      expect(mocks.refreshTokensSingleFlight).toHaveBeenCalledTimes(1);
      expect(mocks.shouldClearSessionForRefreshError).not.toHaveBeenCalled();
    });

    it("retries once on a transient transport error", async () => {
      mocks.refreshTokensSingleFlight
        .mockRejectedValueOnce(new TypeError("fetch failed"))
        .mockResolvedValueOnce({ access_token: "at4", id_token: "it4" });
      decodeByToken({ at4: accessTokenDecoded, it4: idTokenDecoded });
      const client = createRouterClient();
      await setup(client);
      expect(mocks.refreshTokensSingleFlight).toHaveBeenCalledTimes(2);
      const payload = client.json.mock.calls[0][0];
      expect(payload.message).toBe("OK");
      expect(payload.accessTokenEncoded).toBe("at4");
    });

    it("returns REFRESH_FAILED when the transient retry also fails", async () => {
      mocks.refreshTokensSingleFlight.mockRejectedValue(
        new TypeError("still down"),
      );
      const client = createRouterClient();
      await setup(client);
      expect(mocks.refreshTokensSingleFlight).toHaveBeenCalledTimes(2);
      expect(client.json).toHaveBeenCalledWith(
        { message: "REFRESH_FAILED", error: "still down", env },
        { status: 401 },
      );
    });

    it("logs refresh failure in debug mode", async () => {
      mockConfig.isDebugMode = true;
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const err = new Error("x");
      mocks.refreshTokensSingleFlight.mockRejectedValue(err);
      await setup(createRouterClient());
      expect(error).toHaveBeenCalledWith(
        "setup: refresh tokens failed — assessing retry",
        err,
      );
      expect(error).toHaveBeenCalledWith(
        "setup: refresh tokens failed - returning error",
        err,
      );
      log.mockRestore();
      error.mockRestore();
    });
  });

  it.each([false, true])(
    "returns ACCESS_TOKEN_DECODE_FAILED when access token decode throws (debug=%s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      decodeByToken({ at: new Error("bad at"), it: idTokenDecoded });
      const client = createRouterClient();
      await setup(client);
      expect(client.json).toHaveBeenCalledWith(
        { message: "ACCESS_TOKEN_DECODE_FAILED", error: "bad at", env },
        { status: 401 },
      );
      expect(error).toHaveBeenCalledTimes(debug ? 1 : 0);
      error.mockRestore();
    },
  );

  it("returns non-Error decode failures verbatim", async () => {
    mocks.jwtDecoder.mockImplementation(() => {
      throw "raw";
    });
    const client = createRouterClient();
    await setup(client);
    expect(client.json.mock.calls[0][0].error).toBe("raw");
  });

  it.each([false, true])(
    "returns ID_TOKEN_DECODE_FAILED when id token decode throws (debug=%s)",
    async (debug) => {
      mockConfig.isDebugMode = debug;
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      decodeByToken({ at: accessTokenDecoded, it: new Error("bad it") });
      const client = createRouterClient();
      await setup(client);
      expect(client.json).toHaveBeenCalledWith(
        { message: "ID_TOKEN_DECODE_FAILED", error: "bad it", env },
        { status: 401 },
      );
      error.mockRestore();
    },
  );

  it("returns ID_TOKEN_DECODE_FAILED with a non-Error throw", async () => {
    mocks.jwtDecoder.mockImplementation((t: string) => {
      if (t === "it") throw { code: 1 };
      return accessTokenDecoded;
    });
    const client = createRouterClient();
    await setup(client);
    expect(client.json.mock.calls[0][0]).toEqual({
      message: "ID_TOKEN_DECODE_FAILED",
      error: { code: 1 },
      env,
    });
  });

  it.each([
    [null, idTokenDecoded],
    [accessTokenDecoded, null],
  ])("returns TOKENS_MISSING when a decoded token is null", async (a, i) => {
    decodeByToken({ at: a, it: i });
    const client = createRouterClient();
    await setup(client);
    expect(client.json).toHaveBeenCalledWith(
      { message: "TOKENS_MISSING", error: "No access or id token", env },
      { status: 401 },
    );
  });

  it.each([
    [false, new Error("sm fail"), "sm fail"],
    [true, "sm string", "sm string"],
  ])(
    "returns SETUP_FAILED on unexpected errors (debug=%s)",
    async (debug, err, msg) => {
      mockConfig.isDebugMode = debug;
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      mocks.sessionManager.mockRejectedValue(err);
      const client = createRouterClient();
      await setup(client);
      expect(client.json).toHaveBeenCalledWith(
        { message: "SETUP_FAILED", error: msg, env },
        { status: 500 },
      );
      if (debug) {
        expect(error).toHaveBeenCalledWith("setup: failed, error: ", err);
      }
      error.mockRestore();
    },
  );
});
