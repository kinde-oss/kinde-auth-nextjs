import { getHeaders } from "../utils/getHeaders";
import RouterClient from "../routerClients/RouterClient";
import validateState from "../utils/validateState";
import { isPreFetch } from "../utils/isPreFetch";
import { clearStepUpRequest } from "../utils/stepUp/session";

/**
 *
 * @param {RouterClient} routerClient
 */
export const createOrg = async (routerClient: RouterClient) => {
  const headers = await getHeaders(routerClient.req);
  if (isPreFetch(headers)) {
    return routerClient.noContent();
  }

  // Drop abandoned step-up markers so callback does not validate create-org
  // against a prior ACR / max_age request.
  await clearStepUpRequest(routerClient.sessionManager);

  const org_name = routerClient.getSearchParam("org_name");
  const options = {
    org_name: org_name ?? undefined,
    is_create_org: true,
  };

  const passedState = routerClient.searchParams.get("state");

  if (passedState) {
    if (!validateState(passedState)) {
      throw new Error("Invalid state supplied");
    }

    await routerClient.sessionManager.setSessionItem("state", passedState);
  }

  const authUrl = await routerClient.kindeClient.createOrg(
    routerClient.sessionManager,
    options,
  );

  return routerClient.redirect(authUrl.toString());
};
