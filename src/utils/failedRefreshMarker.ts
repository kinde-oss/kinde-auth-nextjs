import { NextRequest, NextResponse } from "next/server";
import { FAILED_REFRESH_COOKIE, ONE_DAY } from "./constants";
import { getStandardCookieOptions } from "./cookies/getStandardCookieOptions";
import { wasRefreshTokenExchangeConfirmed } from "./exchangedRefreshTokenMemory";
import { isStaleRefreshError } from "./isTerminalRefreshError";
import { hasInProcessRefresh } from "./refreshTokensSingleFlight";
import { wouldRepeatStaleBeTerminal } from "./staleRefreshTokenGuard";

/**
 * Remembers, in the browser, that Kinde rejected a refresh token.
 *
 * Kinde answers `invalid_grant` both to a refresh that lost a race and to a
 * token that is dead, so one rejection must not sign the user out.
 * staleRefreshTokenGuard waits for a second one, but it counts in module
 * state: on a serverless host each request can reach an instance that has not
 * seen the first, and the dead token is then retried on every request. A cookie
 * reaches every instance.
 *
 * The cookie holds a hash of the rejected token, so it stops applying as soon
 * as the browser has a different one (the race winner's, or a new sign-in).
 *
 * Known limits:
 * - Clearing cookies is by name. If the browser gets a new session (a new
 *   sign-in, or another instance's refresh) while the second attempt is still
 *   running, the late response removes it. A shorter grace period makes the
 *   refresh case more likely.
 * - The grace period compares the clocks of two instances, so a large
 *   difference between them can shorten it.
 */

/**
 * How long to wait for a race winner's cookies before the token is tried
 * again. The winner's cookies arrive with its page, which can be slow.
 */
export const FAILED_REFRESH_GRACE_MS = 60_000;

export type FailedRefreshState = "none" | "in_grace" | "past_grace";

const hashToken = async (token: string): Promise<string | null> => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

export const getFailedRefreshState = async (
  req: NextRequest,
  refreshToken: string | null,
): Promise<FailedRefreshState> => {
  const marker = req.cookies?.get?.(FAILED_REFRESH_COOKIE)?.value;
  if (!marker || !refreshToken) return "none";

  const [hash, failedAt] = marker.split(".");
  if (hash !== (await hashToken(refreshToken))) return "none";

  const elapsed = Date.now() - Number(failedAt);
  // Not a number, or in the future: the value is not one we wrote.
  if (!(elapsed >= 0)) return "none";

  return elapsed < FAILED_REFRESH_GRACE_MS ? "in_grace" : "past_grace";
};

/**
 * Whether to treat the refresh as failed without asking Kinde again. Not when
 * this process can answer from its own refresh, or already knows enough to
 * settle whether the token is dead.
 */
export const shouldSkipRefresh = (
  state: FailedRefreshState,
  refreshToken: string | null,
): boolean =>
  state === "in_grace" &&
  !!refreshToken &&
  !hasInProcessRefresh(refreshToken) &&
  !wouldRepeatStaleBeTerminal(refreshToken);

/** A second rejection, after the grace period, means the token is dead. */
export const isRepeatedRefreshFailure = (
  state: FailedRefreshState,
  error: unknown,
  refreshToken: string | null,
): boolean =>
  state === "past_grace" &&
  isStaleRefreshError(error) &&
  !!refreshToken &&
  !wasRefreshTokenExchangeConfirmed(refreshToken);

export const markFailedRefresh = async (
  response: NextResponse,
  error: unknown,
  refreshToken: string | null,
): Promise<void> => {
  if (!refreshToken || !isStaleRefreshError(error)) return;

  const hash = await hashToken(refreshToken);
  if (!hash) return;

  response.cookies.set(FAILED_REFRESH_COOKIE, `${hash}.${Date.now()}`, {
    ...getStandardCookieOptions(),
    maxAge: ONE_DAY,
  });
};
