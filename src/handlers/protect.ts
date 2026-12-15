import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { buildStepUpChallenge, type AcrValue } from "@kinde/js-utils";
import { getKindeServerSession as kinde } from "../session/index";
import { config, routes } from "../config/index";
import {
  STEP_UP_ATTEMPT_COOKIE,
  isRecentStepUpAttempt,
} from "../utils/stepUp/attempt";
import { buildStepUpRedirectUrl } from "../utils/stepUp/buildStepUpRedirectUrl";
import {
  canonicalizeAttemptRoute,
  toSafeReturnPath,
} from "../utils/stepUp/returnPath";

export type ProtectConfig = {
  /**
   * Where to return after login / step-up. Strongly recommended when using
   * `acr` / `maxAge`: Next does not always expose the current path via
   * trusted headers, so omitting this can send users to `/` after step-up.
   */
  postLoginRedirectURL?: string;
  orgCode?: string;
  roles?: string[];
  permissions?: string | string[];
  /** Require MFA or passkey context. */
  acr?: AcrValue;
  /**
   * Maximum age of last authentication, in seconds.
   * Must be a positive integer for standing page/API protection — `0` means
   * “re-auth now” on `/step_up` only and would loop forever here.
   */
  maxAge?: number;
  /**
   * Where to send the user when step-up was attempted and still unmet.
   * Must not itself require the same ACR / maxAge (avoids redirect loops).
   */
  stepUpFallbackPath?: string;
};

const siteUrl = (): string => {
  const value = process.env.KINDE_SITE_URL || config.redirectURL;
  if (!value) {
    throw new Error("KINDE_SITE_URL environment variable is not configured");
  }
  return value;
};

/**
 * Best-effort current path from app-controlled request headers only.
 * Does not use Referer / next-url / matched-path (those are prior page or
 * route patterns and would break plain and step-up returnTo).
 */
const relativePathFromTrustedHeaders = async (): Promise<string | null> => {
  try {
    const { headers } = await import("next/headers");
    const h = await headers();
    const site = process.env.KINDE_SITE_URL || config.redirectURL;
    for (const name of ["x-url", "x-forwarded-uri", "x-forwarded-path"]) {
      const path = toSafeReturnPath(h.get(name), site);
      if (path && path !== "/") {
        return path;
      }
    }
  } catch {
    // Pages router / older Next: headers() unavailable — caller falls back.
  }
  return null;
};

/**
 * Return path for step-up / login-with-ACR: explicit config, else trusted
 * header path, else `/`. Preserves legitimate query params (e.g. `state=pending`).
 */
const resolveStepUpReturnPath = async (
  postLoginRedirectURL?: string,
): Promise<string> => {
  const site = process.env.KINDE_SITE_URL || config.redirectURL;
  if (postLoginRedirectURL) {
    return toSafeReturnPath(postLoginRedirectURL, site) ?? "/";
  }
  return (await relativePathFromTrustedHeaders()) ?? "/";
};

/**
 * Route key for matching `step_up_attempt` on API protection.
 * Prefer explicit `postLoginRedirectURL` (same path stamped when step-up was
 * started from a page); otherwise the request pathname+search.
 */
const resolveApiAttemptRoute = (
  req: Request,
  postLoginRedirectURL?: string,
): string => {
  const site = process.env.KINDE_SITE_URL || config.redirectURL;
  if (postLoginRedirectURL) {
    return toSafeReturnPath(postLoginRedirectURL, site) ?? "/";
  }
  try {
    const url = new URL(req.url);
    return canonicalizeAttemptRoute(`${url.pathname}${url.search}`);
  } catch {
    return "/";
  }
};

/**
 * Resolve step-up fallback against the site URL once.
 * `new URL("settings", site)` yields `/settings` (unlike string concat).
 */
const resolveFallbackUrl = (fallback: string): URL => {
  const site = siteUrl();
  if (fallback.startsWith("//")) {
    return new URL(site);
  }
  try {
    return new URL(fallback, site.endsWith("/") ? site : `${site}/`);
  } catch {
    return new URL(site);
  }
};

/** True when fallback would re-enter the same protected route (loop). */
const fallbackTargetsSameRoute = (
  fallback: string,
  currentRoute: string,
): boolean => {
  const resolved = resolveFallbackUrl(fallback);
  const fallbackPath = `${resolved.pathname}${resolved.search}` || "/";
  return (
    canonicalizeAttemptRoute(fallbackPath) ===
    canonicalizeAttemptRoute(currentRoute)
  );
};

const redirectToAuth = async ({
  postLoginRedirectURL,
  orgCode,
  acr,
  maxAge,
}: ProtectConfig) => {
  if (postLoginRedirectURL && typeof postLoginRedirectURL !== "string") {
    throw new TypeError("postLoginRedirectURL must be a string");
  }
  if (orgCode && typeof orgCode !== "string") {
    throw new TypeError("orgCode must be a string");
  }

  const requiresStepUp = acr !== undefined || maxAge !== undefined;

  if (postLoginRedirectURL && !postLoginRedirectURL.startsWith("/")) {
    try {
      new URL(postLoginRedirectURL);
    } catch {
      throw new Error(`Invalid postLoginRedirectURL: ${postLoginRedirectURL}`);
    }
  }

  if (requiresStepUp) {
    const returnPath = await resolveStepUpReturnPath(postLoginRedirectURL);
    // Explicit "/" must be forwarded so callback does not fall back to config.
    const relative = buildStepUpRedirectUrl(
      `${config.apiPath}/${routes.login}`,
      {
        acr,
        maxAge,
        returnTo:
          postLoginRedirectURL != null || returnPath !== "/"
            ? returnPath
            : undefined,
        orgCode,
        asLogin: true,
      },
    );
    redirect(new URL(relative, siteUrl()).toString());
  }

  // Plain protect (no ACR): match pre-step-up behaviour — only forward
  // post_login_redirect_url when the caller configured it. Do not guess
  // from Referer / matched-path (that overrides KINDE_POST_LOGIN_REDIRECT_URL).
  const params = new URLSearchParams();
  if (orgCode != null) params.set("org_code", orgCode);
  if (postLoginRedirectURL) {
    const absoluteReturn = postLoginRedirectURL.startsWith("/")
      ? `${siteUrl()}${postLoginRedirectURL}`
      : postLoginRedirectURL;
    params.set("post_login_redirect_url", absoluteReturn);
  }
  const loginPath = `${siteUrl()}${config.apiPath}/${routes.login}`;
  const query = params.toString();
  redirect(query ? `${loginPath}?${query}` : loginPath);
};

const hasRequiredPermission = async (
  required: string | string[],
  getPermission: (key: string) => Promise<{ isGranted?: boolean } | null>,
  getPermissions: () => Promise<{ permissions?: string[] } | null>,
): Promise<boolean> => {
  if (typeof required === "string") {
    const permission = await getPermission(required);
    return permission?.isGranted === true;
  }

  const result = await getPermissions();
  const granted = Array.isArray(result?.permissions) ? result.permissions : [];
  return required.some((permission) => granted.includes(permission));
};

const assertStandingMaxAge = (maxAge: number | undefined) => {
  if (maxAge === undefined) {
    return;
  }
  if (!Number.isInteger(maxAge) || maxAge <= 0) {
    throw new Error(
      "protectPage/protectApi require maxAge to be a positive integer number of seconds. Use stepUp({ maxAge: 0 }) for a one-shot re-authentication.",
    );
  }
};

const enforceStepUpForPage = async (protectConfig: ProtectConfig) => {
  const requiresStepUp =
    protectConfig.acr !== undefined || protectConfig.maxAge !== undefined;
  if (!requiresStepUp) {
    return;
  }
  assertStandingMaxAge(protectConfig.maxAge);

  const { hasAuthenticationContext } = kinde();
  const meets = await hasAuthenticationContext({
    acr: protectConfig.acr,
    maxAge: protectConfig.maxAge,
  });

  // Read-only in RSC: Next 15 disallows cookies().set during page render.
  // The step_up route handler marks the attempt cookie; we only read it here.
  if (meets) {
    return;
  }

  const route = await resolveStepUpReturnPath(
    protectConfig.postLoginRedirectURL,
  );
  const store = await cookies();
  const attempt = store.get(STEP_UP_ATTEMPT_COOKIE)?.value;
  const fallback = protectConfig.stepUpFallbackPath || "/";

  if (isRecentStepUpAttempt(attempt, route)) {
    if (fallbackTargetsSameRoute(fallback, route)) {
      // Fallback would re-enter this page — escape to site root with error,
      // unless the protected route is already `/` (cannot escape without looping).
      const escape = new URL(siteUrl());
      if (
        canonicalizeAttemptRoute(escape.pathname) ===
        canonicalizeAttemptRoute(route)
      ) {
        throw new Error(
          "Step-up authentication required. Configure stepUpFallbackPath to a route that does not require the same ACR / maxAge.",
        );
      }
      escape.searchParams.set("error", "unmet_authentication_requirements");
      escape.searchParams.set(
        "error_description",
        "Step-up was attempted but the required authentication context is still unmet.",
      );
      redirect(escape.toString());
    }
    redirect(resolveFallbackUrl(fallback).toString());
  }

  const stepUpUrl = buildStepUpRedirectUrl(
    `${config.apiPath}/${routes.stepUp}`,
    {
      acr: protectConfig.acr,
      maxAge: protectConfig.maxAge,
      returnTo:
        protectConfig.postLoginRedirectURL != null || route !== "/"
          ? route
          : undefined,
      orgCode: protectConfig.orgCode,
    },
  );
  redirect(new URL(stepUpUrl, siteUrl()).toString());
};

/**
 * Protects a page: signed-in (+ optional roles/permissions/step-up).
 * Props and return type are inferred from the page callback.
 */
export const protectPage =
  <P, R>(
    Page: (props: P) => R | Promise<R>,
    protectConfig: ProtectConfig = {},
  ) =>
  async (props: P): Promise<R> => {
    assertStandingMaxAge(protectConfig.maxAge);

    const { isAuthenticated, getPermission, getPermissions, getRoles } =
      kinde();

    const isSignedIn = await isAuthenticated();

    if (!isSignedIn) {
      await redirectToAuth(protectConfig);
    }

    if (protectConfig.roles) {
      const roles = await getRoles();
      if (!roles) await redirectToAuth(protectConfig);
      const roleNames = new Set(roles.map((r) => r.name));
      if (!protectConfig.roles.some((role) => roleNames.has(role))) {
        await redirectToAuth(protectConfig);
      }
    }

    if (
      typeof protectConfig.permissions === "string" ||
      Array.isArray(protectConfig.permissions)
    ) {
      const hasPermission = await hasRequiredPermission(
        protectConfig.permissions,
        getPermission,
        getPermissions,
      );
      if (!hasPermission) {
        await redirectToAuth(protectConfig);
      }
    }

    await enforceStepUpForPage(protectConfig);

    return Page(props);
  };

/**
 * Protects an API route. Unmet step-up returns RFC 9470 `WWW-Authenticate`.
 * Extra arguments (e.g. App Router `context` with `params`) are forwarded.
 * Request args and return type are inferred from the handler.
 */
export const protectApi =
  <TArgs extends unknown[], TResult>(
    handler: (req: Request, ...args: TArgs) => TResult | Promise<TResult>,
    protectConfig: ProtectConfig = {},
  ) =>
  async (
    req: Request,
    ...args: TArgs
  ): Promise<TResult | NextResponse | null> => {
    assertStandingMaxAge(protectConfig.maxAge);

    const {
      isAuthenticated,
      getPermission,
      getPermissions,
      getRoles,
      hasAuthenticationContext,
    } = kinde();
    try {
      const isSignedIn = await isAuthenticated();

      if (!isSignedIn) {
        return NextResponse.json(
          { statusCode: 401, message: "Unauthorized" },
          { status: 401 },
        );
      }

      if (protectConfig.roles) {
        const roles = await getRoles();
        if (!roles) {
          return NextResponse.json(
            { statusCode: 401, message: "Unauthorized" },
            { status: 401 },
          );
        }
        const roleNames = new Set(roles.map((r) => r.name));
        if (!protectConfig.roles.some((role) => roleNames.has(role))) {
          return NextResponse.json(
            { statusCode: 401, message: "Unauthorized" },
            { status: 401 },
          );
        }
      }

      if (
        typeof protectConfig.permissions === "string" ||
        Array.isArray(protectConfig.permissions)
      ) {
        const hasPermission = await hasRequiredPermission(
          protectConfig.permissions,
          getPermission,
          getPermissions,
        );
        if (!hasPermission) {
          return NextResponse.json(
            { statusCode: 403, message: "Forbidden" },
            { status: 403 },
          );
        }
      }

      if (
        protectConfig.acr !== undefined ||
        protectConfig.maxAge !== undefined
      ) {
        assertStandingMaxAge(protectConfig.maxAge);
        const meets = await hasAuthenticationContext({
          acr: protectConfig.acr,
          maxAge: protectConfig.maxAge,
        });
        if (!meets) {
          const challenge = buildStepUpChallenge({
            acr: protectConfig.acr,
            maxAge: protectConfig.maxAge,
          });
          // Match middleware: after a recent attempt for this route, return 403
          // so handleStepUpChallenge (401-only) does not auto-retry forever.
          const route = resolveApiAttemptRoute(
            req,
            protectConfig.postLoginRedirectURL,
          );
          const store = await cookies();
          const attempt = store.get(STEP_UP_ATTEMPT_COOKIE)?.value;
          if (isRecentStepUpAttempt(attempt, route)) {
            return NextResponse.json(
              {
                ...challenge.body,
                statusCode: 403,
                message: "Step-up authentication required",
              },
              {
                status: 403,
                headers: challenge.headers,
              },
            );
          }
          return NextResponse.json(challenge.body, {
            status: challenge.status,
            headers: challenge.headers,
          });
        }
      }
    } catch (error) {
      console.error("Error protecting page", error);
      return null;
    }

    return handler(req, ...args);
  };
