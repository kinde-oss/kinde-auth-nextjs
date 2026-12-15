import { NextResponse } from "next/server";
import { buildStepUpChallenge, type AcrValue } from "@kinde/js-utils";
import { config, routes } from "../config/index";
import { KindeAccessToken, KindeIdToken } from "../types";
import { jwtDecoder } from "@kinde/jwt-decoder";
import { isTokenExpired } from "../utils/jwt/validation";
import { getAccessToken } from "../utils/getAccessToken";
import { sessionManager } from "../session/sessionManager";
import { getSplitCookies } from "../utils/cookies/getSplitSerializedCookies";
import { getIdToken } from "../utils/getIdToken";
import { OAuth2CodeExchangeResponse } from "@kinde-oss/kinde-typescript-sdk";
import { copyCookiesToRequest } from "../utils/copyCookiesToRequest";
import { getStandardCookieOptions } from "../utils/cookies/getStandardCookieOptions";
import { isPublicPathMatch } from "../utils/isPublicPathMatch";
import { shouldReturnUnauthorizedJson } from "../utils/shouldReturnUnauthorizedJson";
import { buildAuthRedirectUrl } from "../utils/buildAuthRedirectUrl";
import { refreshTokensSingleFlight } from "../utils/refreshTokensSingleFlight";
import { shouldClearSessionForRefreshError } from "../utils/staleRefreshTokenGuard";
import { clearSessionCookiesOnResponse } from "../utils/clearSessionCookiesOnResponse";
import { tokensMeetAuthenticationContext } from "../utils/stepUp/authenticationContext";
import {
  STEP_UP_ATTEMPT_COOKIE,
  currentRoute,
  isRecentStepUpAttempt,
  stepUpAttemptCookieOptions,
} from "../utils/stepUp/attempt";
import { buildStepUpRedirectUrl } from "../utils/stepUp/buildStepUpRedirectUrl";
import {
  canonicalizeAttemptRoute,
  toSafeReturnPath,
} from "../utils/stepUp/returnPath";

/**
 * Handles invitation code redirect logic.
 * Redirects to the register page with the invitation code, or falls back to
 * the auth redirect URL on error.
 *
 * API/XHR-style requests cannot usefully follow a login redirect, so a 401
 * JSON response is returned instead.
 */
const handleInvitationCodeRedirect = (
  req,
  invitationCode: string,
  registerPage: string,
  authRedirectUrl: string,
  redirectURLBase: string | undefined,
): NextResponse => {
  if (shouldReturnUnauthorizedJson(req)) {
    return NextResponse.json(
      { statusCode: 401, message: "Unauthorized" },
      { status: 401 },
    );
  }

  try {
    const params = new URLSearchParams();
    params.set("invitation_code", invitationCode);
    params.set("is_invitation", "true");

    const registerWithInviteRedirectUrl = `${registerPage}?${params.toString()}`;

    return NextResponse.redirect(
      new URL(
        registerWithInviteRedirectUrl,
        redirectURLBase || config.redirectURL,
      ),
    );
  } catch (error) {
    if (config.isDebugMode) {
      console.error(
        "authMiddleware: error redirecting to register with invitation code",
        error,
      );
    }
    return NextResponse.redirect(
      new URL(authRedirectUrl, redirectURLBase || config.redirectURL),
    );
  }
};

/**
 * Redirects the user to the auth/login page, or returns a 401 JSON response
 * for API/XHR-style requests (non-safe methods, CORS fetch, JSON Accept).
 * Next.js App Router RSC navigations still redirect.
 */
const authRedirect = (
  req,
  authRedirectUrl: string,
  redirectURLBase: string | undefined,
): NextResponse => {
  if (shouldReturnUnauthorizedJson(req)) {
    return NextResponse.json(
      { statusCode: 401, message: "Unauthorized" },
      { status: 401 },
    );
  }
  return NextResponse.redirect(
    new URL(authRedirectUrl, redirectURLBase || config.redirectURL),
  );
};

const handleMiddleware = async (req, options, onSuccess) => {
  const { pathname, search } = req.nextUrl;

  const params = new URLSearchParams(search);
  const invitationCode = params.get("invitation_code");
  const hasInvitationCode = !!invitationCode?.trim();
  const isReturnToCurrentPage = options?.isReturnToCurrentPage;
  const orgCode: string | undefined = options?.orgCode;
  const stepUpAcr: AcrValue | undefined = options?.acr;
  const stepUpMaxAge: number | undefined = options?.maxAge;
  const requiresStepUp = stepUpAcr !== undefined || stepUpMaxAge !== undefined;
  if (
    requiresStepUp &&
    stepUpMaxAge !== undefined &&
    (!Number.isInteger(stepUpMaxAge) || stepUpMaxAge <= 0)
  ) {
    throw new Error(
      "withAuth requires maxAge to be a positive integer number of seconds. Use stepUp({ maxAge: 0 }) for a one-shot re-authentication.",
    );
  }
  const stepUpFallbackPath: string = options?.stepUpFallbackPath || "/";
  const loginPage = options?.loginPage || `${config.apiPath}/${routes.login}`;
  const stepUpPage = `${config.apiPath}/${routes.stepUp}`;
  const callbackPage = `${config.apiPath}/kinde_callback`;
  const registerPage = `${config.apiPath}/${routes.register}`;
  const setupPage = `${config.apiPath}/${routes.setup}`;

  // Let the auth SDK's own routes through without any checks.
  if (
    loginPage == pathname ||
    stepUpPage == pathname ||
    callbackPage == pathname ||
    registerPage == pathname ||
    setupPage == pathname
  ) {
    return NextResponse.next();
  }

  let publicPaths = ["/_next", "/favicon.ico"];
  if (options?.publicPaths !== undefined) {
    if (Array.isArray(options?.publicPaths)) {
      publicPaths = options.publicPaths;
    }
  }

  // Build the URL to send unauthenticated users to, including any optional
  // org_code and post_login_redirect_url query parameters.
  // When the route requires ACR / maxAge, cold-start with login-with-ACR.
  let authRedirectUrl = buildAuthRedirectUrl(loginPage, {
    orgCode,
    isReturnToCurrentPage: isReturnToCurrentPage || requiresStepUp,
    pathname,
    search,
  });
  if (requiresStepUp) {
    authRedirectUrl = buildStepUpRedirectUrl(loginPage, {
      acr: stepUpAcr,
      maxAge: stepUpMaxAge,
      returnTo: `${pathname}${search ?? ""}`,
      orgCode,
      asLogin: true,
    });
  }

  if (hasInvitationCode) {
    return handleInvitationCodeRedirect(
      req,
      invitationCode,
      registerPage,
      authRedirectUrl,
      options?.redirectURLBase,
    );
  }

  const isPublicPath = isPublicPathMatch(
    pathname,
    publicPaths,
    config.isDebugMode,
  );

  // getAccessToken will validate the token
  let kindeAccessToken = await getAccessToken(req);
  // getIdToken will validate the token
  let kindeIdToken = await getIdToken(req);

  // No valid tokens — send to login (or 401 for non-safe methods).
  if ((!kindeAccessToken || !kindeIdToken) && !isPublicPath) {
    if (config.isDebugMode) {
      console.log(
        "authMiddleware: no access or id token, redirecting to login",
      );
    }
    return authRedirect(req, authRedirectUrl, options?.redirectURLBase);
  }

  const session = await sessionManager(req);
  let refreshResponse: OAuth2CodeExchangeResponse | null = null;
  const resp = NextResponse.next();

  // If either token is within 20 seconds of expiry, attempt a silent refresh.
  if (
    isTokenExpired(kindeAccessToken, 20) ||
    isTokenExpired(kindeIdToken, 20)
  ) {
    if (config.isDebugMode) {
      console.log("authMiddleware: access token expired, refreshing");
    }

    const sendResult = (debugMessage: string): NextResponse | undefined => {
      if (config.isDebugMode) {
        console.error(debugMessage);
      }
      if (!isPublicPath) {
        return authRedirect(req, authRedirectUrl, options?.redirectURLBase);
      }
      return undefined;
    };

    try {
      refreshResponse = await refreshTokensSingleFlight(session, false);
      kindeAccessToken = refreshResponse.access_token;
      kindeIdToken = refreshResponse.id_token;
      if (config.isDebugMode) {
        console.log(
          "authMiddleware: tokens refreshed",
          !!refreshResponse.access_token,
          !!refreshResponse.id_token,
        );
      }
    } catch (error) {
      const failedRefreshToken = await session.getSessionItem("refresh_token");
      const failedToken =
        typeof failedRefreshToken === "string" ? failedRefreshToken : null;
      const clearSession = await shouldClearSessionForRefreshError(
        session,
        error,
        failedToken,
      );

      if (!clearSession) {
        // Race loser / first stale / transient transport — leave cookies.
        if (config.isDebugMode) {
          console.error(
            "authMiddleware: non-terminal refresh failure, not clearing cookies",
            error,
          );
        }
        const result = sendResult(
          "authMiddleware: error refreshing tokens (non-terminal)",
        );
        if (result) return result;
        return resp;
      }

      const result = sendResult("authMiddleware: error refreshing tokens");
      if (result) {
        clearSessionCookiesOnResponse(result, req);
        return result;
      }
      clearSessionCookiesOnResponse(resp, req);
      return resp;
    }

    if (!refreshResponse) {
      return isPublicPath
        ? resp
        : authRedirect(req, authRedirectUrl, options?.redirectURLBase);
    }

    try {
      let persistent = true;
      const payload: { ksp?: { persistent: boolean } } | null = jwtDecoder<{
        ksp: { persistent: boolean };
      }>(refreshResponse.access_token);
      if (payload) {
        persistent = payload.ksp?.persistent ?? true;
      }
      // Set the refreshed tokens on the response so layouts/pages can read them
      // immediately without waiting for the next request cycle.
      const splitAccessTokenCookies = getSplitCookies(
        "access_token",
        refreshResponse.access_token,
      );
      splitAccessTokenCookies.forEach((cookie) => {
        if (!persistent) {
          delete cookie.options.maxAge;
        }
        resp.cookies.set(cookie.name, cookie.value, cookie.options);
      });

      const splitIdTokenCookies = getSplitCookies(
        "id_token",
        refreshResponse.id_token,
      );
      splitIdTokenCookies.forEach((cookie) => {
        if (!persistent) {
          delete cookie.options.maxAge;
        }
        resp.cookies.set(cookie.name, cookie.value, cookie.options);
      });

      const standardCookieOptions = getStandardCookieOptions();
      if (!persistent) {
        delete standardCookieOptions.maxAge;
      }
      resp.cookies.set(
        "refresh_token",
        refreshResponse.refresh_token,
        standardCookieOptions,
      );

      // Copy refreshed cookies to the request so Next.js versions prior to
      // 14.2.8 can read them from the request object (not just the response).
      copyCookiesToRequest(req, resp);

      if (config.isDebugMode) {
        console.log("authMiddleware: tokens refreshed and cookies updated");
      }
    } catch (error) {
      const result = sendResult(
        "authMiddleware: error settings new token in cookie",
      );
      if (result) return result;
    }
  }

  // Token refresh (if needed) is always attempted before bailing on public paths,
  // so that public pages still receive up-to-date cookies.
  if (isPublicPath) {
    return resp;
  }

  let accessTokenValue: KindeAccessToken | null = null;
  let idTokenValue: KindeIdToken | null = null;

  try {
    accessTokenValue = jwtDecoder<KindeAccessToken>(kindeAccessToken);
  } catch (error) {
    if (config.isDebugMode) {
      console.error(
        "authMiddleware: access token decode failed, redirecting to login",
      );
    }
    return authRedirect(req, authRedirectUrl, options?.redirectURLBase);
  }

  try {
    idTokenValue = jwtDecoder<KindeIdToken>(kindeIdToken);
  } catch (error) {
    if (config.isDebugMode) {
      console.error(
        "authMiddleware: id token decode failed, redirecting to login",
      );
    }
    return authRedirect(req, authRedirectUrl, options?.redirectURLBase);
  }

  // Step-up: signed-in but missing required ACR / freshness.
  if (requiresStepUp) {
    const requirement = { acr: stepUpAcr, maxAge: stepUpMaxAge };
    const meets = await tokensMeetAuthenticationContext(
      { idToken: idTokenValue, accessToken: accessTokenValue },
      requirement,
    );

    if (!meets) {
      const route = currentRoute(pathname, search);
      const attemptCookie = req.cookies?.get?.(STEP_UP_ATTEMPT_COOKIE)?.value;
      const redirectBase = options?.redirectURLBase || config.redirectURL;

      const copyRespCookies = (response: NextResponse): NextResponse => {
        resp.cookies.getAll().forEach((cookie) => {
          response.cookies.set(cookie.name, cookie.value, { ...cookie });
        });
        return response;
      };

      if (isRecentStepUpAttempt(attemptCookie, route)) {
        if (config.isDebugMode) {
          console.log(
            "authMiddleware: step-up still unmet after recent attempt, fallback",
          );
        }
        if (shouldReturnUnauthorizedJson(req)) {
          // 403 stops handleStepUpChallenge auto-retry (it only acts on 401),
          // but still expose the RFC 9470 challenge for clients that read it.
          const challenge = buildStepUpChallenge({
            acr: stepUpAcr,
            maxAge: stepUpMaxAge,
          });
          return copyRespCookies(
            NextResponse.json(
              {
                ...challenge.body,
                statusCode: 403,
                message: "Step-up authentication required",
              },
              {
                status: 403,
                headers: challenge.headers,
              },
            ),
          );
        }

        // Keep the attempt cookie so revisiting the protected route does not
        // restart /step_up. If fallback === current route, escape to site root
        // with an error query — unless the protected route is already `/`
        // (terminal 403; redirecting would loop).
        const fallbackSafe =
          toSafeReturnPath(stepUpFallbackPath, redirectBase) ??
          (() => {
            try {
              const resolved = new URL(stepUpFallbackPath, redirectBase);
              return `${resolved.pathname}${resolved.search}` || "/";
            } catch {
              return "/";
            }
          })();
        const fallbackSameRoute =
          canonicalizeAttemptRoute(fallbackSafe) ===
          canonicalizeAttemptRoute(route);

        if (fallbackSameRoute) {
          const escape = new URL(redirectBase);
          if (
            canonicalizeAttemptRoute(escape.pathname) ===
            canonicalizeAttemptRoute(route)
          ) {
            const challenge = buildStepUpChallenge({
              acr: stepUpAcr,
              maxAge: stepUpMaxAge,
            });
            return copyRespCookies(
              NextResponse.json(
                {
                  ...challenge.body,
                  statusCode: 403,
                  message: "Step-up authentication required",
                },
                {
                  status: 403,
                  headers: challenge.headers,
                },
              ),
            );
          }
          escape.searchParams.set("error", "unmet_authentication_requirements");
          escape.searchParams.set(
            "error_description",
            "Step-up was attempted but the required authentication context is still unmet.",
          );
          return copyRespCookies(NextResponse.redirect(escape));
        }

        return copyRespCookies(
          NextResponse.redirect(new URL(stepUpFallbackPath, redirectBase)),
        );
      }

      if (config.isDebugMode) {
        console.log("authMiddleware: context unmet, redirecting to step_up");
      }

      if (shouldReturnUnauthorizedJson(req)) {
        // Same RFC 9470 challenge as protectApi so handleStepUpChallenge works.
        const challenge = buildStepUpChallenge({
          acr: stepUpAcr,
          maxAge: stepUpMaxAge,
        });
        return copyRespCookies(
          NextResponse.json(challenge.body, {
            status: challenge.status,
            headers: challenge.headers,
          }),
        );
      }

      // Do not stamp step_up_attempt here — /step_up marks it after support
      // checks so a failed step_up cannot poison the next visit for 10m.
      // Use the raw path for returnTo so legitimate query params are kept.
      const stepUpRedirectUrl = buildStepUpRedirectUrl(stepUpPage, {
        acr: stepUpAcr,
        maxAge: stepUpMaxAge,
        returnTo: `${pathname}${search ?? ""}` || undefined,
        orgCode,
      });
      return copyRespCookies(
        NextResponse.redirect(new URL(stepUpRedirectUrl, redirectBase)),
      );
    }

    // Context met — clear a prior attempt marker if present.
    if (req.cookies?.get?.(STEP_UP_ATTEMPT_COOKIE)) {
      resp.cookies.set(
        STEP_UP_ATTEMPT_COOKIE,
        "",
        stepUpAttemptCookieOptions(0),
      );
    }
  }

  // Awaited so that an async isAuthorized callback is judged on its resolved
  // value; an un-awaited Promise is always truthy.
  const customValidationValid = options?.isAuthorized
    ? await options.isAuthorized({ req, token: accessTokenValue })
    : true;

  if (customValidationValid && onSuccess) {
    if (config.isDebugMode) {
      console.log("authMiddleware: invoking onSuccess callback");
    }
    const callbackResult = await onSuccess({
      token: accessTokenValue,
      user: {
        family_name: idTokenValue.family_name,
        given_name: idTokenValue.given_name,
        email: idTokenValue.email,
        id: idTokenValue.sub,
        picture: idTokenValue.picture,
      },
    });

    // If the onSuccess callback returned its own response, forward our
    // refreshed token cookies onto it before returning.
    if (callbackResult instanceof NextResponse) {
      if (config.isDebugMode) {
        console.log(
          "authMiddleware: onSuccess callback returned a response, copying our cookies to it",
        );
      }

      resp.cookies.getAll().forEach((cookie) => {
        callbackResult.cookies.set(cookie.name, cookie.value, {
          ...cookie,
        });
      });

      copyCookiesToRequest(req, callbackResult);

      return callbackResult;
    }

    if (config.isDebugMode) {
      console.log(
        "authMiddleware: onSuccess callback did not return a response, returning our response",
      );
    }

    return resp;
  }

  if (customValidationValid) {
    if (config.isDebugMode) {
      console.log(
        "authMiddleware: customValidationValid is true, returning response",
      );
    }
    return resp;
  }

  if (config.isDebugMode) {
    console.log("authMiddleware: default behaviour, redirecting to login");
  }

  return authRedirect(req, authRedirectUrl, options?.redirectURLBase);
};

/**
 * @param {Request} [req]
 * @param {function(req: Request & {kindeAuth: {user: any, token: string}})} [onIsAuthorized]
 */
export function withAuth(...args) {
  // most basic usage - no options
  if (!args.length || args[0] instanceof Request) {
    // @ts-ignore
    return handleMiddleware(...args);
  }

  // passing through the kindeAuth data to the middleware function
  if (typeof args[0] === "function") {
    const middleware = args[0];
    const options = args[1];
    return async (...args) =>
      await handleMiddleware(args[0], options, async ({ token, user }) => {
        args[0].kindeAuth = { token, user };
        return await middleware(...args);
      });
  }

  // includes options
  const options = args[0];
  // @ts-ignore
  return async (...args) => await handleMiddleware(args[0], options);
}
