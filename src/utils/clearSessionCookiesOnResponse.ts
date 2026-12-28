import { NextResponse } from "next/server";
import { COOKIE_LIST, GLOBAL_COOKIE_OPTIONS } from "./constants";
import { config } from "../config";
import {
  isKindeSessionCookieName,
  isSignInCookieName,
} from "./isKindeSessionCookieName";

/**
 * Emit Max-Age=0 clearing cookies on a middleware/App Router response.
 * Use only for confirmed-terminal auth failures — never for first-chance
 * STALE_REFRESH_TOKEN or transient transport failures.
 *
 * Keeps the cookies of a sign-in in progress: the visitor may be signing in
 * again in another tab, and its callback fails without them.
 */
export const clearSessionCookiesOnResponse = (
  response: NextResponse,
  req: { cookies?: { getAll?: () => { name: string }[] } },
): void => {
  const cookieNames = new Set<string>();

  try {
    const fromRequest = req.cookies?.getAll?.() ?? [];
    fromRequest.forEach((cookie) => {
      if (isKindeSessionCookieName(cookie.name)) {
        cookieNames.add(cookie.name);
      }
    });
  } catch {
    // Request cookies unavailable — still clear well-known names below.
  }

  COOKIE_LIST.forEach((name) => cookieNames.add(name));

  cookieNames.forEach((name) => {
    if (isSignInCookieName(name)) return;
    response.cookies.set(name, "", {
      ...GLOBAL_COOKIE_OPTIONS,
      domain: config.cookieDomain ? config.cookieDomain : undefined,
      maxAge: 0,
    });
  });
};
