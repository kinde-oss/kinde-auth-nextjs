import RouterClient from "../routerClients/RouterClient";
import { isPreFetch } from "../utils/isPreFetch";
import { getHeaders } from "../utils/getHeaders";
import validateState from "../utils/validateState";
import { config } from "../config/index";
import { formatAcrValues, formatMaxAge } from "../utils/stepUp/params";
import {
  clearStepUpRequest,
  rememberStepUpRequest,
} from "../utils/stepUp/session";

/**
 *
 * @param {RouterClient} routerClient
 */
export const login = async (routerClient: RouterClient) => {
  const headers = await getHeaders(routerClient.req);
  if (isPreFetch(headers)) {
    return routerClient.noContent();
  }

  const passedState = routerClient.searchParams.get("state");

  if (passedState) {
    if (!validateState(passedState)) {
      throw new Error("Invalid state supplied");
    }

    await routerClient.sessionManager.setSessionItem("state", passedState);
  }

  // Login-with-ACR (middleware cold start): remember so unmet_* callback
  // errors can report what was asked without restarting login.
  // Plain login clears any stale step_up_* markers so a later callback does
  // not validate/roll back against an old request.
  const acrValues = routerClient.searchParams.get("acr_values");
  const maxAgeRaw = routerClient.searchParams.get("max_age");
  const isLoginWithAcr = Boolean(acrValues || maxAgeRaw != null);

  if (isLoginWithAcr) {
    try {
      const acrValuesParam = acrValues
        ? formatAcrValues(acrValues)
        : undefined;
      const maxAgeParam =
        maxAgeRaw != null && maxAgeRaw !== ""
          ? formatMaxAge(Number(maxAgeRaw))
          : undefined;
      if (acrValuesParam || maxAgeParam !== undefined) {
        await rememberStepUpRequest(routerClient.sessionManager, {
          acrValuesParam,
          maxAgeParam,
          maxAge:
            maxAgeParam !== undefined ? Number(maxAgeParam) : undefined,
        });
      } else {
        await clearStepUpRequest(routerClient.sessionManager);
      }
    } catch {
      // Invalid acr_values / max_age on login are left to Kinde; do not block login.
      await clearStepUpRequest(routerClient.sessionManager);
    }
  } else {
    await clearStepUpRequest(routerClient.sessionManager);
  }

  // Always send supports_reauth (pre-step-up behaviour). ACR / max_age are
  // already present on the query when this is login-with-ACR.
  const authUrl = await routerClient.kindeClient.login(
    routerClient.sessionManager,
    {
      authUrlParams: {
        ...Object.fromEntries(routerClient.searchParams),
        supports_reauth: "true",
      },
    },
  );

  const postLoginRedirectURL =
    routerClient.getSearchParam("post_login_redirect_url") ||
    config.postLoginRedirectURL;

  if (postLoginRedirectURL) {
    await routerClient.sessionManager.setSessionItem(
      "post_login_redirect_url",
      postLoginRedirectURL,
    );
  }

  return routerClient.redirect(authUrl.toString());
};
