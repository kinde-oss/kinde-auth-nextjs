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

type DecodedClaims = {
  acr?: unknown;
  amr?: unknown;
  auth_time?: unknown;
  iss?: unknown;
};

const readDecodedTokens = async (
  req?: NextApiRequest,
  res?: NextApiResponse,
): Promise<{
  idToken: DecodedClaims | null;
  accessToken: DecodedClaims | null;
}> => {
  const session = await sessionManager(req, res);
  const idTokenRaw = await session.getSessionItem("id_token");
  const accessTokenRaw = await session.getSessionItem("access_token");

  let idToken: DecodedClaims | null = null;
  let accessToken: DecodedClaims | null = null;

  if (typeof idTokenRaw === "string" && idTokenRaw) {
    try {
      idToken = jwtDecoder<DecodedClaims>(idTokenRaw);
    } catch {
      idToken = null;
    }
  }

  if (typeof accessTokenRaw === "string" && accessTokenRaw) {
    try {
      accessToken = jwtDecoder<DecodedClaims>(accessTokenRaw);
    } catch {
      accessToken = null;
    }
  }

  return { idToken, accessToken };
};

export const getAuthenticationContextFactory =
  (req?: NextApiRequest, res?: NextApiResponse) =>
  async (): Promise<AuthenticationContext | null> => {
    const tokens = await readDecodedTokens(req, res);
    return getAuthenticationContextFromTokens(tokens, {
      // Always apply discovery for session reads so maxAge consumers can trust authTime.
      checkDiscovery: true,
    });
  };

export const hasAuthenticationContextFactory =
  (req?: NextApiRequest, res?: NextApiResponse) =>
  async (
    requirement: AuthenticationContextRequirement,
  ): Promise<boolean> => {
    const tokens = await readDecodedTokens(req, res);
    return tokensMeetAuthenticationContext(tokens, requirement);
  };

export const isStepUpSupportedFactory =
  () => async (): Promise<boolean> => {
    if (!config.issuerURL) {
      return false;
    }
    return isStepUpSupported(config.issuerURL).catch(() => false);
  };
