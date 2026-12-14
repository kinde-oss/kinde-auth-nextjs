import { ResponseCookie } from "next/dist/compiled/@edge-runtime/cookies";

export const TWENTY_NINE_DAYS = 2505600;

export const GLOBAL_COOKIE_OPTIONS: Partial<ResponseCookie> = {
  sameSite: "lax",
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};

export const COOKIE_LIST = [
  "ac-state-key",
  "id_token_payload",
  "id_token",
  "access_token_payload",
  "access_token",
  "user",
  "refresh_token",
  "post_login_redirect_url",
  "step_up_acr",
  "step_up_max_age",
  "step_up_started_at",
  "step_up_attempt",
];

/** Session keys that remember a step-up (or login-with-ACR) request across the callback. */
export const STEP_UP_SESSION_KEYS = {
  acr: "step_up_acr",
  maxAge: "step_up_max_age",
  startedAt: "step_up_started_at",
} as const;

/** OAuth callback errors that must not restart login (React / RFC 9470 semantics). */
export const STEP_UP_CALLBACK_ERRORS = [
  "unmet_authentication_requirements",
  "login_required",
] as const;

export const MAX_COOKIE_LENGTH = 3000;
