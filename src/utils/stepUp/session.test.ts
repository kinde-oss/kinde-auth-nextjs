import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  clearStepUpRequest,
  rememberStepUpRequest,
  resolveActiveStepUpRequest,
} from "./session";

const makeSession = (items: Record<string, unknown> = {}) => {
  const store = new Map<string, unknown>(Object.entries(items));
  return {
    store,
    getSessionItem: vi.fn(async (key: string) => store.get(key) ?? null),
    setSessionItem: vi.fn(async (key: string, value: unknown) => {
      store.set(key, value);
    }),
    removeSessionItem: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
};

describe("resolveActiveStepUpRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns active for a remembered request", async () => {
    const now = 1_700_000_000;
    const session = makeSession({
      step_up_acr: "mfa",
      step_up_max_age: "300",
      step_up_started_at: String(now - 30),
    });

    const result = await resolveActiveStepUpRequest(session);
    expect(result.active).toBe(true);
    expect(result.remembered.acr).toBe("mfa");
    expect(session.store.has("step_up_acr")).toBe(true);
  });

  it("keeps markers active when startedAt is old (fail-closed)", async () => {
    const now = 1_700_000_000;
    const session = makeSession({
      step_up_acr: "mfa",
      step_up_started_at: String(now - 20 * 60),
    });

    const result = await resolveActiveStepUpRequest(session);
    expect(result.active).toBe(true);
    expect(result.remembered.acr).toBe("mfa");
    expect(session.store.has("step_up_acr")).toBe(true);
  });

  it("returns inactive when no markers exist", async () => {
    const session = makeSession();
    const result = await resolveActiveStepUpRequest(session);
    expect(result.active).toBe(false);
    expect(result.remembered.acr).toBeNull();
  });

  it("rememberStepUpRequest writes startedAt", async () => {
    const session = makeSession();
    await rememberStepUpRequest(session, {
      acrValuesParam: "mfa",
      maxAgeParam: "0",
      maxAge: 0,
    });
    expect(session.store.get("step_up_acr")).toBe("mfa");
    expect(session.store.get("step_up_max_age")).toBe("0");
    expect(session.store.get("step_up_started_at")).toMatch(/^\d+$/);
    await clearStepUpRequest(session);
    expect(session.store.size).toBe(0);
  });
});
