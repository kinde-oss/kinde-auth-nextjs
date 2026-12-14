import { getAccessTokenFactory } from "./getAccessToken";
import { getBooleanFlagFactory } from "./getBooleanFlag";
import { getFlagFactory } from "./getFlag";
import { getIdTokenFactory } from "./getIdToken";
import { getIntegerFlagFactory } from "./getIntegerFlag";
import { getOrganizationFactory } from "./getOrganization";
import { getPermissionFactory } from "./getPermission";
import { getPermissionsFactory } from "./getPermissions";
import { getStringFlagFactory } from "./getStringFlag";
import { getUserFactory } from "./getUser";
import { getUserOrganizationsFactory } from "./getUserOrganizations";
import { isAuthenticatedFactory } from "./isAuthenticated";
import { getAccessTokenRawFactory } from "./getAccessTokenRaw";
import { getIdTokenRawFactory } from "./getIdTokenRaw";
import { sessionManager } from "./sessionManager";
import { getRolesFactory } from "./getRoles";
import { getClaimFactory } from "./getClaim";
import { config } from "../config/index";
import { NextApiRequest, NextApiResponse } from "next";
import { getEntitlementsFactory } from "./getEntitlements";
import {
  getAuthenticationContextFactory,
  hasAuthenticationContextFactory,
  isStepUpSupportedFactory,
} from "./getAuthenticationContext";
import { OAuth2CodeExchangeResponse } from "@kinde-oss/kinde-typescript-sdk";
import type {
  AuthenticationContext,
  AuthenticationContextRequirement,
} from "@kinde/js-utils";
import {
  KindeAccessToken,
  KindeIdToken,
  KindeOrganization,
  KindeOrganizations,
  KindePermission,
  KindePermissions,
  KindeUser,
  KindeRoles,
} from "../types";
import { getEntitlementsResponse } from "@kinde-oss/kinde-auth-react/utils";

const sessionHandler = (
  req?: NextApiRequest,
  res?: NextApiResponse,
): {
  refreshTokens: () => Promise<OAuth2CodeExchangeResponse>;
  getAccessToken: () => Promise<KindeAccessToken> | null;
  getBooleanFlag: (
    code: string,
    defaultValue: boolean,
  ) => Promise<boolean> | null | undefined;
  getFlag: (
    code: string,
    defaultValue: string | number | boolean,
    flagType: string,
  ) => any | null;
  getIdToken: () => Promise<KindeIdToken> | null;
  getIdTokenRaw: () => Promise<string> | null;
  getAccessTokenRaw: () => Promise<string> | null;
  getIntegerFlag: (
    code: string,
    defaultValue: number,
  ) => Promise<number> | null | undefined;
  getOrganization: <T>() => Promise<KindeOrganization<T> | null>;
  getPermission: (key: string) => Promise<KindePermission> | null;
  getPermissions: () => Promise<KindePermissions | null>;
  getStringFlag: (
    code: string,
    defaultValue: string,
  ) => Promise<string> | null | undefined;
  getUser: <T = Record<string, any>>() => Promise<KindeUser<T> | null>;
  getUserOrganizations: () => Promise<KindeOrganizations | null>;
  isAuthenticated: () => Promise<boolean> | null;
  getRoles: () => Promise<KindeRoles | null>;
  getClaim: (
    claim: string,
    tokenKey?: "access_token" | "id_token",
  ) => Promise<{ name: string; value: string }> | null;
  getEntitlements: () => Promise<getEntitlementsResponse | null>;
  getAuthenticationContext: () => Promise<AuthenticationContext | null>;
  hasAuthenticationContext: (
    requirement: AuthenticationContextRequirement,
  ) => Promise<boolean>;
  isStepUpSupported: () => Promise<boolean>;
} => {
  return {
    /**
     * This method is designed to work exclusively with the Pages Router in Next.js.
     * It is not compatible with the App Router.
     *
     * App Router users should use the `refreshData` method in `useKindeBrowserClient` instead.
     */
    refreshTokens: async () => {
      try {
        const { refreshTokensSingleFlight } =
          await import("../utils/refreshTokensSingleFlight.js");
        const response = await refreshTokensSingleFlight(
          await sessionManager(req, res),
          true,
        );
        return response;
      } catch (error) {
        if (config.isDebugMode) {
          console.error(error);
        }
        return null;
      }
    },
    getAccessToken: getAccessTokenFactory(req, res),
    getBooleanFlag: getBooleanFlagFactory(req, res),
    getFlag: getFlagFactory(req, res),
    getIdToken: getIdTokenFactory(req, res),
    getIdTokenRaw: getIdTokenRawFactory(req, res),
    getAccessTokenRaw: getAccessTokenRawFactory(req, res),
    getIntegerFlag: getIntegerFlagFactory(req, res),
    getOrganization: getOrganizationFactory(req, res),
    getPermission: getPermissionFactory(req, res),
    getPermissions: getPermissionsFactory(req, res),
    getStringFlag: getStringFlagFactory(req, res),
    getUser: getUserFactory(req, res),
    getUserOrganizations: getUserOrganizationsFactory(req, res),
    isAuthenticated: isAuthenticatedFactory(req, res),
    getRoles: getRolesFactory(req, res),
    getClaim: getClaimFactory(req, res),
    getEntitlements: getEntitlementsFactory(req, res),
    getAuthenticationContext: getAuthenticationContextFactory(req, res),
    hasAuthenticationContext: hasAuthenticationContextFactory(req, res),
    isStepUpSupported: isStepUpSupportedFactory(),
  };
};

export { sessionHandler as getKindeServerSession };
