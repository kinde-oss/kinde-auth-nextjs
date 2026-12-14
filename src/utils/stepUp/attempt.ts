/**
 * Loop guard for middleware / protect helpers (React ProtectedRoute equivalent).
 *
 * Attempt cookie is stamped by `/step_up` only after authorize URL construction
 * succeeds (and on unsupported-issuer controlled redirects). Callback clears it
 * on successful step-up. Matching uses canonicalizeAttemptRoute so error query
 * params from callback do not break the guard.
 */

import type { ResponseCookie } from "next/dist/compiled/@edge-runtime/cookies";
import * as cookie from "cookie";
import { config } from "../../config/index";
import { GLOBAL_COOKIE_OPTIONS } from "../constants";
import { canonicalizeAttemptRoute } from "./returnPath";

export const STEP_UP_ATTEMPT_COOKIE = "step_up_attempt";
export const STEP_UP_ATTEMPT_TTL_MS = 10 * 60 * 1000;

type AttemptPayload = {
  route: string;
  at: number;
};

/** Shared set/clear options so middleware, step_up, and callback agree. */
export const stepUpAttemptCookieOptions = (
  maxAge: number,
): Partial<ResponseCookie> & cookie.CookieSerializeOptions => ({
  ...GLOBAL_COOKIE_OPTIONS,
  domain: config.cookieDomain ? config.cookieDomain : undefined,
  maxAge,
  path: GLOBAL_COOKIE_OPTIONS.path ?? "/",
});

export const currentRoute = (pathname: string, search: string): string =>
  canonicalizeAttemptRoute(`${pathname}${search ?? ""}`);

export const serializeStepUpAttempt = (route: string): string =>
  JSON.stringify({
    route: canonicalizeAttemptRoute(route),
    at: Date.now(),
  } satisfies AttemptPayload);

/**
 * True when a recent attempt marker exists for this route (after canonicalizing
 * transient error query params on both sides).
 */
export const isRecentStepUpAttempt = (
  raw: string | undefined | null,
  route: string,
  now = Date.now(),
): boolean => {
  if (!raw) {
    return false;
  }
  try {
    const parsed = JSON.parse(raw) as AttemptPayload;
    if (
      typeof parsed?.route !== "string" ||
      typeof parsed?.at !== "number" ||
      !Number.isFinite(parsed.at)
    ) {
      return false;
    }
    const stamped = canonicalizeAttemptRoute(parsed.route);
    const current = canonicalizeAttemptRoute(route);
    return stamped === current && now - parsed.at < STEP_UP_ATTEMPT_TTL_MS;
  } catch {
    return false;
  }
};

type CookieJar = {
  set: (
    name: string,
    value: string,
    options: Partial<ResponseCookie>,
  ) => void;
};

type PagesResponse = {
  getHeader?: (name: string) => number | string | string[] | undefined;
  setHeader?: (name: string, value: string | string[]) => void;
};

/**
 * Persist the attempt cookie with the shared 10-minute TTL.
 * App Router: `next/headers` cookies(). Pages: `Set-Cookie` on `res`.
 * Never uses sessionManager (29-day session maxAge).
 */
export const persistStepUpAttemptCookie = async (
  route: string,
  pagesRes?: PagesResponse | null,
): Promise<void> => {
  const value = serializeStepUpAttempt(route);
  const options = stepUpAttemptCookieOptions(
    Math.floor(STEP_UP_ATTEMPT_TTL_MS / 1000),
  );

  try {
    const { cookies } = await import("next/headers");
    const store = (await cookies()) as unknown as CookieJar;
    store.set(STEP_UP_ATTEMPT_COOKIE, value, options);
    return;
  } catch {
    // Pages router or non-Next cookie store.
  }

  if (pagesRes?.setHeader) {
    const serialized = cookie.serialize(
      STEP_UP_ATTEMPT_COOKIE,
      value,
      options,
    );
    const existing = pagesRes.getHeader?.("Set-Cookie");
    const list = Array.isArray(existing)
      ? existing.map(String)
      : existing
        ? [String(existing)]
        : [];
    pagesRes.setHeader("Set-Cookie", [
      ...list.filter((c) => !c.startsWith(`${STEP_UP_ATTEMPT_COOKIE}=`)),
      serialized,
    ]);
  }
};

/** Clear the attempt cookie with matching domain/path options. */
export const clearStepUpAttemptCookieStore = async (
  pagesRes?: PagesResponse | null,
): Promise<void> => {
  const options = stepUpAttemptCookieOptions(0);

  try {
    const { cookies } = await import("next/headers");
    const store = (await cookies()) as unknown as CookieJar;
    store.set(STEP_UP_ATTEMPT_COOKIE, "", options);
    return;
  } catch {
    // Pages router.
  }

  if (pagesRes?.setHeader) {
    const serialized = cookie.serialize(STEP_UP_ATTEMPT_COOKIE, "", options);
    const existing = pagesRes.getHeader?.("Set-Cookie");
    const list = Array.isArray(existing)
      ? existing.map(String)
      : existing
        ? [String(existing)]
        : [];
    pagesRes.setHeader("Set-Cookie", [
      ...list.filter((c) => !c.startsWith(`${STEP_UP_ATTEMPT_COOKIE}=`)),
      serialized,
    ]);
  }
};
