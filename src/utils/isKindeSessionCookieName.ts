import { COOKIE_LIST, SIGN_IN_COOKIES } from "./constants";

const matchesNameOrChunk = (cookieName: string, names: string[]): boolean =>
  names.some(
    (name) =>
      cookieName === name || new RegExp(`^${name}\\d+$`).test(cookieName),
  );

/**
 * Match a Kinde session cookie exactly, or a chunked variant (`access_token1`).
 * Avoids `startsWith("user")` wiping host cookies like `user_prefs`.
 */
export const isKindeSessionCookieName = (cookieName: string): boolean =>
  matchesNameOrChunk(cookieName, COOKIE_LIST);

/** Match a cookie that belongs to a sign-in in progress, or a chunk of one. */
export const isSignInCookieName = (cookieName: string): boolean =>
  matchesNameOrChunk(cookieName, SIGN_IN_COOKIES);
