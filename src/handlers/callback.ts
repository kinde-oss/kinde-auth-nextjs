import { config, routes } from "../config/index";
import RouterClient from "../routerClients/RouterClient";
import {
  STEP_UP_CALLBACK_ERRORS,
  STEP_UP_SESSION_KEYS,
} from "../utils/constants";
import {
  clearStepUpAttemptCookieStore,
  STEP_UP_ATTEMPT_COOKIE,
} from "../utils/stepUp/attempt";
import {
  clearStepUpRequest,
  readRememberedStepUpRequest,
  resolveActiveStepUpRequest,
} from "../utils/stepUp/session";
import { jwtDecoder } from "@kinde/jwt-decoder";
import { readSessionTokenAfterExchange } from "../utils/stepUp/pendingCookies";
import {
  returnedContextMeetsRequest,
  standingMaxAgeWouldReject,
} from "../utils/stepUp/validateReturnedContext";

const tokenSubject = (token: string | null | undefined): string | null => {
  if (!token) {
    return null;
  }
  try {
    const claims = jwtDecoder<{ sub?: unknown }>(token);
    return typeof claims?.sub === "string" ? claims.sub : null;
  } catch {
    return null;
  }
};

/** Clears the loop-guard cookie with shared domain/path options. */
const clearStepUpAttemptCookie = async (
  routerClient: RouterClient,
): Promise<void> => {
  await routerClient.sessionManager.removeSessionItem(STEP_UP_ATTEMPT_COOKIE);
  const pagesRes = (routerClient as { res?: unknown }).res as
    | {
        getHeader?: (name: string) => number | string | string[] | undefined;
        setHeader?: (name: string, value: string | string[]) => void;
      }
    | undefined;
  await clearStepUpAttemptCookieStore(pagesRes);
};

const redirectToLogin = (routerClient: RouterClient) => {
  const loginUrl = new URL(
    `${config.redirectURL}${config.apiPath}/${routes.login}`,
  );
  const state = routerClient.getSearchParam("state");
  if (state) {
    loginUrl.searchParams.set("state", state);
  }
  return routerClient.redirect(loginUrl.toString());
};

const isStepUpCallbackError = (error: string | null): boolean =>
  error !== null &&
  STEP_UP_CALLBACK_ERRORS.includes(
    error.toLowerCase() as (typeof STEP_UP_CALLBACK_ERRORS)[number],
  );

const postLoginAllowedRegex = (): RegExp | null => {
  if (!config.postLoginAllowedURLRegex) {
    return null;
  }
  try {
    return new RegExp(config.postLoginAllowedURLRegex);
  } catch (error) {
    console.error("Invalid postLoginAllowedURLRegex pattern:", error);
    throw new Error(
      `Invalid postLoginAllowedURLRegex pattern: ${(error as Error).message}`,
    );
  }
};

const isPostLoginRedirectAllowed = (url: string): boolean => {
  const compiled = postLoginAllowedRegex();
  if (!compiled) {
    return true;
  }
  return compiled.test(url);
};

/**
 * Allowlisted post-login URL, or the app site root when missing / disallowed.
 * Relatives are resolved against `siteUrl` before testing. Path-shaped
 * allowlists (e.g. `^/payouts`) only apply to same-origin URLs so
 * `https://evil/…` / `//evil/…` cannot open-redirect via a matching path.
 */
const allowedPostLoginUrl = (
  postLoginRedirectURL: string | undefined | null,
  siteUrl: string,
): URL => {
  if (!postLoginRedirectURL) {
    return new URL(siteUrl);
  }

  // Protocol-relative URLs resolve off-site via `new URL(…, siteUrl)`.
  if (postLoginRedirectURL.startsWith("//")) {
    return new URL(siteUrl);
  }

  let resolved: URL;
  try {
    resolved = /^https?:\/\//i.test(postLoginRedirectURL)
      ? new URL(postLoginRedirectURL)
      : new URL(postLoginRedirectURL, siteUrl);
  } catch {
    return new URL(siteUrl);
  }

  const site = new URL(siteUrl);
  const sameOrigin = resolved.origin === site.origin;

  if (!config.postLoginAllowedURLRegex) {
    return resolved;
  }

  // Raw-string allowlist matches only for the origin-only trailing-slash case
  // (`https://portal.example.com` → href ends with `/`). Unrestricted raw
  // checks let `…/safe/../admin` pass a `…/safe/` pattern before normalization.
  const isOriginOnlyTrailingSlashCase =
    /^https?:\/\//i.test(postLoginRedirectURL) &&
    resolved.href === `${postLoginRedirectURL}/`;

  if (sameOrigin) {
    const path = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    if (
      isPostLoginRedirectAllowed(resolved.href) ||
      isPostLoginRedirectAllowed(path) ||
      (isOriginOnlyTrailingSlashCase &&
        isPostLoginRedirectAllowed(postLoginRedirectURL))
    ) {
      return resolved;
    }
    return new URL(siteUrl);
  }

  // Off-site: absolute href must match — never accept on path alone.
  if (
    isPostLoginRedirectAllowed(resolved.href) ||
    (isOriginOnlyTrailingSlashCase &&
      isPostLoginRedirectAllowed(postLoginRedirectURL))
  ) {
    return resolved;
  }
  return new URL(siteUrl);
};

/**
 * Builds the post-callback redirect, preferring the remembered return URL when
 * the allowlist accepts it.
 */
const resolvePostAuthRedirect = async (
  routerClient: RouterClient,
): Promise<{ url: URL; consumedPostLoginRedirect: boolean }> => {
  const postLoginRedirectURLFromMemory =
    (await routerClient.sessionManager.getSessionItem(
      "post_login_redirect_url",
    )) as string | null;

  if (postLoginRedirectURLFromMemory) {
    await routerClient.sessionManager.removeSessionItem(
      "post_login_redirect_url",
    );
  }

  const postLoginRedirectURL = postLoginRedirectURLFromMemory
    ? postLoginRedirectURLFromMemory
    : config.postLoginRedirectURL;

  const site = routerClient.clientConfig.siteUrl;
  const url = allowedPostLoginUrl(postLoginRedirectURL, site);
  const usedReturn =
    Boolean(postLoginRedirectURL) && url.href !== new URL(site).href;

  return { url, consumedPostLoginRedirect: usedReturn };
};

/**
 * Keys the typescript-sdk writes as session cookies. Omits `user` /
 * `*_payload` — `removeSessionItem` uses `startsWith`, so deleting `user`
 * would wipe host cookies like `user_prefs` (see isKindeSessionCookieName).
 */
const SESSION_TOKEN_KEYS = [
  "access_token",
  "id_token",
  "refresh_token",
] as const;

const removeSessionTokens = async (routerClient: RouterClient) => {
  for (const key of SESSION_TOKEN_KEYS) {
    await routerClient.sessionManager.removeSessionItem(key);
  }
};

/**
 * Terminal step-up / ACR callback errors: keep the existing session, never
 * restart login (that loops). Mirror React's onError semantics by returning
 * the user to returnTo with the OAuth error on the query string.
 */
const handleStepUpCallbackError = async (routerClient: RouterClient) => {
  const error = routerClient.getSearchParam("error")!.toLowerCase();
  const errorDescription =
    routerClient.getSearchParam("error_description") ?? "";
  const oauthState = routerClient.getSearchParam("state");
  const storedState = (await routerClient.sessionManager.getSessionItem(
    "ac-state-key",
  )) as string | null;

  // CSRF: only honour the error when state matches what we stored.
  // Do not clear step-up markers on mismatch — a forged error callback must
  // not disable validation for the legitimate in-flight exchange.
  if (!oauthState || !storedState || oauthState !== storedState) {
    return routerClient.redirect(routerClient.clientConfig.siteUrl);
  }

  await routerClient.sessionManager.removeSessionItem("ac-state-key");

  const remembered = await readRememberedStepUpRequest(
    routerClient.sessionManager,
  );
  await clearStepUpRequest(routerClient.sessionManager);

  const accessToken =
    await routerClient.sessionManager.getSessionItem("access_token");
  const refreshToken =
    await routerClient.sessionManager.getSessionItem("refresh_token");
  const hasSession = Boolean(accessToken || refreshToken);

  // Cold login-with-ACR failure has no session to keep: do not send the user
  // back to the protected return URL (middleware would restart the loop).
  let redirectUrl: URL;
  if (hasSession) {
    ({ url: redirectUrl } = await resolvePostAuthRedirect(routerClient));
  } else {
    await routerClient.sessionManager.removeSessionItem(
      "post_login_redirect_url",
    );
    redirectUrl = new URL(routerClient.clientConfig.siteUrl);
  }

  redirectUrl.searchParams.set("error", error);
  if (errorDescription) {
    redirectUrl.searchParams.set("error_description", errorDescription);
  }
  if (remembered.acr) {
    redirectUrl.searchParams.set("acr", remembered.acr);
  }
  if (remembered.maxAge != null) {
    redirectUrl.searchParams.set("max_age", remembered.maxAge);
  }

  return routerClient.redirect(redirectUrl.toString());
};

export const callback = async (routerClient: RouterClient) => {
  const errorParam = routerClient.getSearchParam("error");
  if (errorParam) {
    if (errorParam?.toLowerCase() === "login_link_expired") {
      const reauthState = routerClient.getSearchParam("reauth_state");
      if (reauthState) {
        try {
          const decodedAuthState = atob(reauthState);
          const parsedReauthState = JSON.parse(decodedAuthState);
          if (parsedReauthState) {
            const urlParams = new URLSearchParams(parsedReauthState);
            const loginRoute = new URL(
              `${config.redirectURL}${config.apiPath}/${routes.login}`,
            );
            loginRoute.search = urlParams.toString();
            return routerClient.redirect(loginRoute.toString());
          }
        } catch {
          return redirectToLogin(routerClient);
        }
      }
      return redirectToLogin(routerClient);
    }

    if (isStepUpCallbackError(errorParam)) {
      // Only keep-session for step-up / login-with-ACR flows we started.
      // Plain OAuth login_required / unmet_* (no markers) keep redirectToLogin.
      const remembered = await readRememberedStepUpRequest(
        routerClient.sessionManager,
      );
      const startedAt = (await routerClient.sessionManager.getSessionItem(
        STEP_UP_SESSION_KEYS.startedAt,
      )) as string | null;
      const hadStepUpIntent =
        remembered.acr != null ||
        remembered.maxAge != null ||
        startedAt != null;

      if (hadStepUpIntent) {
        return handleStepUpCallbackError(routerClient);
      }
    }

    return redirectToLogin(routerClient);
  }

  const postLoginRedirectURLFromMemory =
    (await routerClient.sessionManager.getSessionItem(
      "post_login_redirect_url",
    )) as string;

  if (postLoginRedirectURLFromMemory) {
    await routerClient.sessionManager.removeSessionItem(
      "post_login_redirect_url",
    );
  }

  const postLoginRedirectURL = postLoginRedirectURLFromMemory
    ? postLoginRedirectURLFromMemory
    : config.postLoginRedirectURL;

  // Snapshot session before exchange so a failed step-up context check can roll back.
  // Markers from an abandoned step-up are cleared by login/register/createOrg;
  // if markers remain (even past TTL), enforce context (fail-closed).
  const {
    active: hadStepUpRequest,
    remembered,
    startedAt: stepUpStartedAt,
  } = await resolveActiveStepUpRequest(routerClient.sessionManager);

  const previousAccessToken = (await routerClient.sessionManager.getSessionItem(
    "access_token",
  )) as string | null;
  const previousIdToken = (await routerClient.sessionManager.getSessionItem(
    "id_token",
  )) as string | null;
  const previousRefreshToken =
    (await routerClient.sessionManager.getSessionItem("refresh_token")) as
      string | null;
  const previousAccessTokenPayload =
    await routerClient.sessionManager.getSessionItem("access_token_payload");
  const previousIdTokenPayload =
    await routerClient.sessionManager.getSessionItem("id_token_payload");
  const previousUser = await routerClient.sessionManager.getSessionItem("user");
  const hadPreviousSession = Boolean(
    previousAccessToken || previousRefreshToken,
  );

  try {
    await routerClient.kindeClient.handleRedirectToApp(
      routerClient.sessionManager,
      routerClient.getUrl(),
    );
  } catch (error) {
    if (config.isDebugMode) {
      console.error("callback", error);
    }

    if (error.message.includes("Expected: State not found")) {
      return routerClient.json(
        {
          error:
            `Error: State not found.\nTo resolve this error please visit our docs https://docs.kinde.com/developer-tools/sdks/backend/nextjs-sdk/#state-not-found-error` +
            error.message,
        },
        { status: 500 },
      );
    }

    return routerClient.json({ error: error.message }, { status: 500 });
  }

  if (hadStepUpRequest) {
    // Pages Router: getSessionItem still reads req.cookies (pre-exchange).
    // Prefer tokens from this response's Set-Cookie (see pendingCookies).
    const pagesRes = (routerClient as { res?: unknown }).res as
      | {
          getHeader?: (name: string) => number | string | string[] | undefined;
        }
      | undefined;
    const newAccessToken = await readSessionTokenAfterExchange(
      routerClient.sessionManager,
      "access_token",
      pagesRes,
    );
    const newIdToken = await readSessionTokenAfterExchange(
      routerClient.sessionManager,
      "id_token",
      pagesRes,
    );
    const newRefreshToken = await readSessionTokenAfterExchange(
      routerClient.sessionManager,
      "refresh_token",
      pagesRes,
    );

    const refreshMissing = Boolean(previousRefreshToken) && !newRefreshToken;

    const contextOk =
      !refreshMissing &&
      returnedContextMeetsRequest({
        idToken: newIdToken,
        accessToken: newAccessToken,
        requestedAcr: remembered.acr,
        requestedMaxAge: remembered.maxAge,
        stepUpStartedAt,
      });

    if (!contextOk) {
      if (config.isDebugMode) {
        console.error(
          "callback: step-up tokens did not meet requested context; restoring session",
        );
      }

      if (hadPreviousSession) {
        // Restore prior AT/IT. Keep the new refresh token when the exchange
        // issued one — the IdP may have rotated/revoked the old RT.
        // Only remove via sessionManager when previous was set for token keys
        // (startsWith-safe). Never removeSessionItem("user") — prefix wipe.
        const restoreToken = async (
          key: (typeof SESSION_TOKEN_KEYS)[number],
          previous: unknown,
        ): Promise<void> => {
          if (previous != null) {
            await routerClient.sessionManager.setSessionItem(key, previous);
          } else {
            await routerClient.sessionManager.removeSessionItem(key);
          }
        };
        await restoreToken("access_token", previousAccessToken);
        await restoreToken("id_token", previousIdToken);
        if (previousAccessTokenPayload != null) {
          await routerClient.sessionManager.setSessionItem(
            "access_token_payload",
            previousAccessTokenPayload,
          );
        }
        if (previousIdTokenPayload != null) {
          await routerClient.sessionManager.setSessionItem(
            "id_token_payload",
            previousIdTokenPayload,
          );
        }
        if (previousUser != null) {
          await routerClient.sessionManager.setSessionItem(
            "user",
            previousUser,
          );
        }
        const previousSub =
          tokenSubject(previousIdToken) || tokenSubject(previousAccessToken);
        const newSub = tokenSubject(newIdToken) || tokenSubject(newAccessToken);
        // Keep a rotated RT only when both subjects are known and equal.
        // Refresh-only prior sessions (no AT/IT) cannot verify identity — restore.
        const sameVerifiedSubject =
          previousSub != null && newSub != null && previousSub === newSub;
        if (!newRefreshToken || !sameVerifiedSubject) {
          await restoreToken("refresh_token", previousRefreshToken);
        }
        // else: leave newRefreshToken already written by handleRedirectToApp
      } else {
        // Cold start: drop the new tokens so the user is not left "signed in"
        // with a context that failed the requested ACR / max_age.
        await removeSessionTokens(routerClient);
      }

      await clearStepUpRequest(routerClient.sessionManager);

      // Existing session → allowlisted returnTo. Cold start → site root so a
      // protected return URL cannot restart a step-up loop while unsigned.
      const redirectUrl = hadPreviousSession
        ? allowedPostLoginUrl(
            postLoginRedirectURL,
            routerClient.clientConfig.siteUrl,
          )
        : new URL(routerClient.clientConfig.siteUrl);

      redirectUrl.searchParams.set(
        "error",
        "unmet_authentication_requirements",
      );
      redirectUrl.searchParams.set(
        "error_description",
        refreshMissing
          ? "Step-up did not return a replacement refresh token."
          : "Step-up did not meet the requested authentication context.",
      );
      if (remembered.acr) {
        redirectUrl.searchParams.set("acr", remembered.acr);
      }
      if (remembered.maxAge != null) {
        redirectUrl.searchParams.set("max_age", remembered.maxAge);
      }
      return routerClient.redirect(redirectUrl.toString());
    }

    // Context met (with callback skew). Drop request markers. Only clear the
    // attempt cookie when standing maxAge would also accept — otherwise keep
    // the guard so protect/middleware hit fallback/403 instead of looping.
    await clearStepUpRequest(routerClient.sessionManager);
    if (
      !standingMaxAgeWouldReject({
        idToken: newIdToken,
        accessToken: newAccessToken,
        requestedMaxAge: remembered.maxAge,
      })
    ) {
      await clearStepUpAttemptCookie(routerClient);
    }
  } else {
    await clearStepUpRequest(routerClient.sessionManager);
    await clearStepUpAttemptCookie(routerClient);
  }

  const state = (await routerClient.sessionManager.getSessionItem(
    "state",
  )) as string;
  await routerClient.sessionManager.removeSessionItem("state");

  const url = allowedPostLoginUrl(
    postLoginRedirectURL,
    routerClient.clientConfig.siteUrl,
  );
  state && url.searchParams.set("state", state);
  return routerClient.redirect(url.toString());
};
