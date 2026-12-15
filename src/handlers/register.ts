import RouterClient from "../routerClients/RouterClient";
import { getHeaders } from "../utils/getHeaders";
import { isPreFetch } from "../utils/isPreFetch";
import validateState from "../utils/validateState";
import { config } from "../config/index";
import { clearStepUpRequest } from "../utils/stepUp/session";

/**
 *
 * @param {RouterClient} routerClient
 */
export const register = async (routerClient: RouterClient) => {
  const headers = await getHeaders(routerClient.req);
  if (isPreFetch(headers)) {
    return routerClient.noContent();
  }

  // Drop abandoned step-up markers so callback does not validate this
  // registration against a prior ACR / max_age request.
  await clearStepUpRequest(routerClient.sessionManager);

  const authUrl = await routerClient.kindeClient.register(
    routerClient.sessionManager,
    {
      authUrlParams: {
        ...Object.fromEntries(routerClient.searchParams),
        // Preserve pre-step-up register behaviour.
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

  const passedState = routerClient.searchParams.get("state");

  if (passedState) {
    if (!validateState(passedState)) {
      throw new Error("Invalid state supplied");
    }

    await routerClient.sessionManager.setSessionItem("state", passedState);
  }

  return routerClient.redirect(authUrl.toString());
};
