import { isStepUpSupported } from "@kinde/js-utils";
import { config, routes } from "../config/index";
import RouterClient from "../routerClients/RouterClient";
import { getHeaders } from "../utils/getHeaders";
import { isPreFetch } from "../utils/isPreFetch";
import {
  persistStepUpAttemptCookie,
  STEP_UP_ATTEMPT_COOKIE,
} from "../utils/stepUp/attempt";
import { formatAcrValues, formatMaxAge } from "../utils/stepUp/params";
import {
  canonicalizeAttemptRoute,
  toSafeReturnPath,
} from "../utils/stepUp/returnPath";
import {
  clearStepUpRequest,
  parseStepUpRequest,
  rememberStepUpRequest,
} from "../utils/stepUp/session";

const isPromptNone = (value: string | null): boolean =>
  typeof value === "string" && value.toLowerCase() === "none";

const pagesResFrom = (routerClient: RouterClient) =>
  (routerClient as { res?: unknown }).res as
    | {
        getHeader?: (name: string) => number | string | string[] | undefined;
        setHeader?: (name: string, value: string | string[]) => void;
      }
    | undefined;

/**
 * Safe return path for post_login storage — keeps legitimate query params.
 * Loop-guard stamp uses canonicalizeAttemptRoute separately.
 */
const cleanReturnPath = (returnTo: string | undefined): string =>
  toSafeReturnPath(returnTo, config.redirectURL) ?? "/";

/**
 * Starts an interactive step-up (or login-with-ACR when unsigned).
 * Uses the typescript-sdk auth-code flow so httpOnly cookies stay in sync.
 */
export const stepUp = async (routerClient: RouterClient) => {
  const headers = await getHeaders(routerClient.req);
  if (isPreFetch(headers)) {
    return routerClient.noContent();
  }

  if (
    isPromptNone(routerClient.searchParams.get("prompt")) ||
    isPromptNone(routerClient.getSearchParam("prompt"))
  ) {
    throw new Error(
      "stepUp cannot send prompt=none. Kinde cannot collect a factor without a screen.",
    );
  }

  let request;
  try {
    request = parseStepUpRequest(routerClient.searchParams);
  } catch (error) {
    throw error instanceof Error
      ? error
      : new Error("stepUp requires acr or maxAge.");
  }

  // Explicit query returnTo (including "/") drives loop-guard + storage.
  // Config fallback is only when the query param is omitted.
  const queryReturn = routerClient.getSearchParam("post_login_redirect_url");
  const hasExplicitReturn = queryReturn != null;
  const attemptReturnPath = cleanReturnPath(
    hasExplicitReturn ? queryReturn : undefined,
  );
  const postLoginRedirectURL = cleanReturnPath(
    hasExplicitReturn ? queryReturn : config.postLoginRedirectURL,
  );

  const accessToken =
    await routerClient.sessionManager.getSessionItem("access_token");
  const refreshToken =
    await routerClient.sessionManager.getSessionItem("refresh_token");
  const isAuthenticated = Boolean(accessToken || refreshToken);

  // Unsigned users: login already asking for the required context (one round-trip).
  const orgCode =
    routerClient.getSearchParam("org_code") ||
    routerClient.searchParams.get("org_code") ||
    undefined;

  if (!isAuthenticated) {
    const loginUrl = new URL(
      `${routerClient.clientConfig.siteUrl}${config.apiPath}/${routes.login}`,
    );
    if (request.acrValuesParam) {
      loginUrl.searchParams.set("acr_values", request.acrValuesParam);
    }
    if (request.maxAgeParam !== undefined) {
      loginUrl.searchParams.set("max_age", request.maxAgeParam);
    }
    if (orgCode) {
      loginUrl.searchParams.set("org_code", orgCode);
    }
    if (hasExplicitReturn || postLoginRedirectURL !== "/") {
      loginUrl.searchParams.set(
        "post_login_redirect_url",
        postLoginRedirectURL,
      );
    }
    await rememberStepUpRequest(routerClient.sessionManager, request);
    return routerClient.redirect(loginUrl.toString());
  }

  if (!config.issuerURL) {
    throw new Error(
      "The environment variable 'KINDE_ISSUER_URL' is required for step-up.",
    );
  }

  const supported = await isStepUpSupported(config.issuerURL);
  if (!supported) {
    // Fail closed without a 500: mark attempt so middleware/protect hit fallback,
    // then return the user to a clean returnTo with an error query.
    await clearStepUpRequest(routerClient.sessionManager);
    await persistStepUpAttemptCookie(
      canonicalizeAttemptRoute(attemptReturnPath),
      pagesResFrom(routerClient),
    );
    const site = new URL(routerClient.clientConfig.siteUrl);
    let dest: URL;
    try {
      dest =
        postLoginRedirectURL === "/"
          ? new URL(site.href)
          : new URL(postLoginRedirectURL, site);
      // Fail closed: never leave the app origin (path tricks / bad config).
      if (dest.origin !== site.origin) {
        dest = new URL(site.href);
      }
    } catch {
      dest = new URL(site.href);
    }
    dest.searchParams.set("error", "step_up_not_supported");
    dest.searchParams.set(
      "error_description",
      "Step-up is not supported on this environment.",
    );
    return routerClient.redirect(dest.toString());
  }

  const acrValuesParam = request.acrValuesParam;
  const maxAgeParam = request.maxAgeParam;

  if (acrValuesParam) {
    formatAcrValues(acrValuesParam);
  }
  if (maxAgeParam !== undefined) {
    formatMaxAge(Number(maxAgeParam));
  }

  await rememberStepUpRequest(routerClient.sessionManager, {
    ...request,
    acrValuesParam,
    maxAgeParam,
  });

  if (hasExplicitReturn || postLoginRedirectURL !== "/") {
    // Store explicit "/" so callback does not fall back to config /dashboard.
    await routerClient.sessionManager.setSessionItem(
      "post_login_redirect_url",
      postLoginRedirectURL,
    );
  } else {
    // Drop a stale return URL so omitted returnTo does not reuse an old cookie.
    await routerClient.sessionManager.removeSessionItem(
      "post_login_redirect_url",
    );
  }

  const authUrlParams: Record<string, string> = {
    supports_reauth: "true",
  };
  if (acrValuesParam) {
    authUrlParams.acr_values = acrValuesParam;
  }
  if (maxAgeParam !== undefined) {
    authUrlParams.max_age = maxAgeParam;
  }
  if (orgCode) {
    authUrlParams.org_code = orgCode;
  }

  // Build authorize URL first — only then stamp the attempt cookie so a thrown
  // login() cannot leave a 10m poison marker without an IdP round-trip.
  const authUrl = await routerClient.kindeClient.login(
    routerClient.sessionManager,
    { authUrlParams },
  );

  // Stamp with the route protect/middleware will compare (explicit returnTo
  // or "/"), not config.postLoginRedirectURL — those can disagree and loop.
  await persistStepUpAttemptCookie(
    canonicalizeAttemptRoute(attemptReturnPath),
    pagesResFrom(routerClient),
  );

  return routerClient.redirect(authUrl.toString());
};

// Re-export for tests that assert cookie name.
export { STEP_UP_ATTEMPT_COOKIE };
