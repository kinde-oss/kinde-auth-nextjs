import {
  hasAuthenticationContext as meetsAuthenticationContext,
  isStepUpSupported,
  readAuthenticationContext,
  type AcrValue,
  type AuthenticationContext,
  type AuthenticationContextRequirement,
} from "@kinde/js-utils";
import { config } from "../../config/index";

export type {
  AuthenticationContext,
  AuthenticationContextRequirement,
  AcrValue,
};

type TokenClaims = {
  acr?: unknown;
  amr?: unknown;
  auth_time?: unknown;
  iss?: unknown;
};

/**
 * Reads authentication context from decoded token payloads (ID token preferred).
 * When `maxAge` checks need a trustworthy `authTime`, pass `checkDiscovery: true`
 * so an unsupported issuer clears `authTime` (js-utils rule).
 */
export const getAuthenticationContextFromTokens = async (
  tokens: {
    idToken?: TokenClaims | null;
    accessToken?: TokenClaims | null;
  },
  options?: { checkDiscovery?: boolean },
): Promise<AuthenticationContext | null> => {
  const ctx = readAuthenticationContext(tokens);
  if (!ctx) {
    return null;
  }

  if (!options?.checkDiscovery) {
    return ctx;
  }

  const domain = config.issuerURL;
  if (!domain) {
    return { ...ctx, authTime: null };
  }

  const issuer =
    (typeof tokens.idToken?.iss === "string" && tokens.idToken.iss) ||
    (typeof tokens.accessToken?.iss === "string" && tokens.accessToken.iss) ||
    null;

  if (!issuer || !issuerMatchesDomain(issuer, domain)) {
    return { ...ctx, authTime: null };
  }

  const supported = await isStepUpSupported(domain).catch(() => false);
  if (!supported) {
    return { ...ctx, authTime: null };
  }

  return ctx;
};

/** Whether `ctx` meets `requirement` at `now` (unix seconds). */
export const hasAuthenticationContext = (
  ctx: AuthenticationContext,
  requirement: AuthenticationContextRequirement,
  now?: number,
): boolean => meetsAuthenticationContext(ctx, requirement, now);

/**
 * Convenience: read tokens → context → check requirement.
 * Runs discovery when `requirement.maxAge` is set.
 */
export const tokensMeetAuthenticationContext = async (
  tokens: {
    idToken?: TokenClaims | null;
    accessToken?: TokenClaims | null;
  },
  requirement: AuthenticationContextRequirement,
  now?: number,
): Promise<boolean> => {
  const needsDiscovery = requirement.maxAge != null;
  const ctx = await getAuthenticationContextFromTokens(tokens, {
    checkDiscovery: needsDiscovery,
  });
  if (!ctx) {
    return false;
  }
  return hasAuthenticationContext(ctx, requirement, now);
};

const issuerMatchesDomain = (issuer: string, domain: string): boolean => {
  try {
    const tokenOrigin = new URL(issuer).origin;
    const configuredOrigin = new URL(domain).origin;
    return tokenOrigin === configuredOrigin;
  } catch {
    return false;
  }
};
