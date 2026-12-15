import { NextApiRequest, NextApiResponse } from "next";
import { jwtDecoder } from "@kinde/jwt-decoder";
import type {
  AuthenticationContext,
  AuthenticationContextRequirement,
} from "@kinde/js-utils";
import { config } from "../config/index";
import { isStepUpSupported } from "@kinde/js-utils";
import { sessionManager } from "./sessionManager";
import {
  getAuthenticationContextFromTokens,
  tokensMeetAuthenticationContext,
} from "../utils/stepUp/authenticationContext";
import { isTokenExpired, validateToken } from "../utils/jwt/validation";

type DecodedClaims = {
  acr?: unknown;
  amr?: unknown;
  auth_time?: unknown;
  iss?: unknown;
};

/**
 * Read session tokens only after signature / issuer / expiry checks.
 * Unsigned or forged cookies must not influence ACR / auth_time assurance.
 */
const readValidatedDecodedTokens = async (
  req?: NextApiRequest,
  res?: NextApiResponse,
): Promise<{
  idToken: DecodedClaims | null;
  accessToken: DecodedClaims | null;
}> => {
  const session = await sessionManager(req, res);
  const idTokenRaw = await session.getSessionItem("id_token");
  const accessTokenRaw = await session.getSessionItem("access_token");

  const decodeIfValid = async (raw: unknown): Promise<DecodedClaims | null> => {
    if (typeof raw !== "string" || !raw) {
      return null;
    }
    const valid = await validateToken({ token: raw });
    if (!valid || isTokenExpired(raw)) {
      return null;
    }
    try {
      return jwtDecoder<DecodedClaims>(raw);
    } catch {
      return null;
    }
  };

  const [idToken, accessToken] = await Promise.all([
    decodeIfValid(idTokenRaw),
    decodeIfValid(accessTokenRaw),
  ]);

  return { idToken, accessToken };
};

export const getAuthenticationContextFactory =
  (req?: NextApiRequest, res?: NextApiResponse) =>
  async (): Promise<AuthenticationContext | null> => {
    const tokens = await readValidatedDecodedTokens(req, res);
    return getAuthenticationContextFromTokens(tokens, {
      // Always apply discovery for session reads so maxAge consumers can trust authTime.
      checkDiscovery: true,
    });
  };

export const hasAuthenticationContextFactory =
  (req?: NextApiRequest, res?: NextApiResponse) =>
  async (requirement: AuthenticationContextRequirement): Promise<boolean> => {
    const tokens = await readValidatedDecodedTokens(req, res);
    return tokensMeetAuthenticationContext(tokens, requirement);
  };

export const isStepUpSupportedFactory = () => async (): Promise<boolean> => {
  if (!config.issuerURL) {
    return false;
  }
  return isStepUpSupported(config.issuerURL).catch(() => false);
};
