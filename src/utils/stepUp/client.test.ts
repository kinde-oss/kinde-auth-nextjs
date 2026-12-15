import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../config/index", () => ({
  config: { apiPath: "/api/auth" },
  routes: { stepUp: "step_up" },
}));

vi.mock("@kinde/js-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@kinde/js-utils")>();
  return {
    ...actual,
  };
});

import { stepUp, handleStepUpChallenge } from "./client";
import { buildStepUpChallenge, StepUpRequiredError } from "@kinde/js-utils";

describe("client stepUp helpers", () => {
  const assign = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("window", {
      location: {
        pathname: "/payouts",
        search: "",
        hash: "",
        assign,
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("navigates to /api/auth/step_up with acr and returnTo", () => {
    stepUp({ acr: "mfa", maxAge: 300 });
    expect(assign).toHaveBeenCalledWith(
      "/api/auth/step_up?acr=mfa&max_age=300&post_login_redirect_url=%2Fpayouts",
    );
  });

  it("handleStepUpChallenge starts step-up for a challenge response", async () => {
    const challenge = buildStepUpChallenge({ acr: "phr", maxAge: 0 });
    const response = new Response(JSON.stringify(challenge.body), {
      status: 401,
      headers: challenge.headers,
    });

    await expect(handleStepUpChallenge(response)).resolves.toBe(true);
    expect(assign).toHaveBeenCalledWith(
      expect.stringContaining("/api/auth/step_up?acr=phr&max_age=0"),
    );
  });

  it("handleStepUpChallenge ignores unrelated responses", async () => {
    const response = new Response("nope", { status: 401 });
    await expect(handleStepUpChallenge(response)).resolves.toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it("handleStepUpChallenge accepts StepUpRequiredError", async () => {
    await expect(
      handleStepUpChallenge(
        new StepUpRequiredError({ acr: "mfa", maxAge: 60 }),
      ),
    ).resolves.toBe(true);
    expect(assign).toHaveBeenCalledWith(
      expect.stringContaining("acr=mfa&max_age=60"),
    );
  });

  it("handleStepUpChallenge forwards orgCode", async () => {
    const challenge = buildStepUpChallenge({ acr: "mfa" });
    const response = new Response(JSON.stringify(challenge.body), {
      status: 401,
      headers: challenge.headers,
    });

    await expect(
      handleStepUpChallenge(response, { orgCode: "org_abc" }),
    ).resolves.toBe(true);
    expect(assign).toHaveBeenCalledWith(
      expect.stringContaining("org_code=org_abc"),
    );
  });

  it("handleStepUpChallenge does not re-navigate on terminal page errors", async () => {
    vi.stubGlobal("window", {
      location: {
        pathname: "/payouts",
        search: "?error=unmet_authentication_requirements",
        hash: "",
        assign,
      },
    });
    const challenge = buildStepUpChallenge({ acr: "mfa" });
    const response = new Response(JSON.stringify(challenge.body), {
      status: 401,
      headers: challenge.headers,
    });

    await expect(handleStepUpChallenge(response)).resolves.toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });
});
