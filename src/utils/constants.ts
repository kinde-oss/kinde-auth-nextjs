import { ResponseCookie } from "next/dist/compiled/@edge-runtime/cookies";

export const TWENTY_NINE_DAYS = 2505600;
export const ONE_DAY = 86400;

export const GLOBAL_COOKIE_OPTIONS: Partial<ResponseCookie> = {
  sameSite: "lax",
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

/** Set when Kinde rejects a refresh token. See failedRefreshMarker.ts. */
export const FAILED_REFRESH_COOKIE = "kinde_refresh_failed";

/** Set when a sign-in starts, and needed until its callback. */
export const SIGN_IN_COOKIES = ["ac-state-key", "post_login_redirect_url"];

export const COOKIE_LIST = [
  ...SIGN_IN_COOKIES,
  "id_token_payload",
  "id_token",
  "access_token_payload",
  "access_token",
  "user",
  "refresh_token",
  FAILED_REFRESH_COOKIE,
];

export const MAX_COOKIE_LENGTH = 3000;
