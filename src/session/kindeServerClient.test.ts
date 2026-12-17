import { describe, it, expect, vi } from "vitest";

const mockClient = vi.hoisted(() => ({ refreshTokens: vi.fn() }));
// Record creation calls outside of vi.fn's call history: the client is
// created at module load, and Vitest resets mock history before each test.
const createCalls = vi.hoisted(() => [] as unknown[][]);
const mockCreate = vi.hoisted(() =>
  vi.fn((...args: unknown[]) => {
    createCalls.push(args);
    return mockClient;
  }),
);
const mockConfig = vi.hoisted(() => ({
  clientOptions: { clientId: "client", authDomain: "https://x.kinde.com" },
}));

vi.mock("@kinde-oss/kinde-typescript-sdk", () => ({
  createKindeServerClient: mockCreate,
  GrantType: { AUTHORIZATION_CODE: "AUTHORIZATION_CODE" },
}));
vi.mock("../config/index", () => ({ config: mockConfig }));

import { kindeClient } from "./kindeServerClient";

describe("kindeServerClient", () => {
  it("creates a single authorization code client with the configured options at load", () => {
    expect(createCalls).toEqual([
      ["AUTHORIZATION_CODE", mockConfig.clientOptions],
    ]);
    expect(kindeClient).toBe(mockClient);
  });
});
