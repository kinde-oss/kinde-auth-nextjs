import { jwtDecoder } from "@kinde/jwt-decoder";
import { highestAcrFromList } from "./params";

/** Allow ±30s clock skew between Kinde and the app (Expo parity). */
export const STEP_UP_CLOCK_SKEW_SECONDS = 30;

type TokenClaims = {
  acr?: unknown;
  auth_time?: unknown;
  nonce?: unknown;
};

/**
 * Whether the tokens returned after a step-up (or login-with-ACR) meet what
 * we asked for. `maxAge === 0` means "since step-up started", not literally
 * zero seconds old.
 *
 * Clock skew (`STEP_UP_CLOCK_SKEW_SECONDS`) applies to both bounds, including
 * `maxAge === 0`: an `auth_time` up to that window before `stepUpStartedAt`
 * can still pass (IdP / app clock drift).
 */
export const returnedContextMeetsRequest = ({
  idToken,
  accessToken,
  requestedAcr,
  requestedMaxAge,
  stepUpStartedAt,
  now = Math.floor(Date.now() / 1000),
}: {
  idToken?: string | null;
  accessToken?: string | null;
  requestedAcr?: string | null;
  requestedMaxAge?: string | number | null;
  /** Unix seconds when step-up / login-with-ACR started (`max_age=0`). */
  stepUpStartedAt?: string | number | null;
  now?: number;
}): boolean => {
  let claims: TokenClaims | null = null;
  if (idToken) {
    try {
      claims = jwtDecoder<TokenClaims>(idToken);
    } catch {
      return false;
    }
  } else if (accessToken) {
    try {
      claims = jwtDecoder<TokenClaims>(accessToken);
    } catch {
      return false;
    }
  } else {
    return false;
  }

  if (requestedAcr) {
    const required = highestAcrFromList(requestedAcr);
    if (required) {
      const actual =
        typeof claims.acr === "string" ? highestAcrFromList(claims.acr) : null;
      const rank = { mfa: 1, phr: 2 } as const;
      const currentRank =
        actual === "mfa" || actual === "phr" ? rank[actual] : 0;
      if (currentRank < rank[required]) {
        return false;
      }
    }
  }

  if (requestedMaxAge != null && requestedMaxAge !== "") {
    const maxAge = Number(requestedMaxAge);
    if (!Number.isInteger(maxAge) || maxAge < 0) {
      return false;
    }
    const authTime = claims.auth_time;
    if (typeof authTime !== "number" || !Number.isFinite(authTime)) {
      return false;
    }

    const startedAt =
      stepUpStartedAt != null && stepUpStartedAt !== ""
        ? Number(stepUpStartedAt)
        : NaN;
    const earliest =
      maxAge === 0 && Number.isFinite(startedAt) ? startedAt : now - maxAge;

    if (
      authTime < earliest - STEP_UP_CLOCK_SKEW_SECONDS ||
      authTime > now + STEP_UP_CLOCK_SKEW_SECONDS
    ) {
      return false;
    }
  }

  return true;
};

/**
 * Standing protect/middleware maxAge rule (js-utils): fail when
 * `now - auth_time > maxAge`. No callback skew — used so we do not clear
 * `step_up_attempt` when the page gate would still reject.
 *
 * Returns false for omitted / non-positive maxAge (`0` is one-shot step-up).
 */
export const standingMaxAgeWouldReject = ({
  idToken,
  accessToken,
  requestedMaxAge,
  now = Math.floor(Date.now() / 1000),
}: {
  idToken?: string | null;
  accessToken?: string | null;
  requestedMaxAge?: string | number | null;
  now?: number;
}): boolean => {
  if (requestedMaxAge == null || requestedMaxAge === "") {
    return false;
  }
  const maxAge = Number(requestedMaxAge);
  if (!Number.isInteger(maxAge) || maxAge <= 0) {
    return false;
  }

  let authTime: number | null = null;
  for (const token of [idToken, accessToken]) {
    if (!token) {
      continue;
    }
    try {
      const claims = jwtDecoder<TokenClaims>(token);
      if (
        typeof claims?.auth_time === "number" &&
        Number.isFinite(claims.auth_time)
      ) {
        authTime = claims.auth_time;
        break;
      }
    } catch {
      // try next token
    }
  }

  if (authTime == null) {
    return true;
  }
  return now - authTime > maxAge;
};
