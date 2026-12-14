import {
  parseStepUpChallenge,
  stepUpRequiredFromResponse,
  StepUpRequiredError,
  type AcrValue,
} from "@kinde/js-utils";
import { config, routes } from "../../config/index";
import { buildStepUpRedirectUrl } from "./buildStepUpRedirectUrl";

export type ClientStepUpParams = {
  acr?: AcrValue;
  maxAge?: number;
  returnTo?: string;
  orgCode?: string;
};

/** Same-origin path (pathname + search + hash) for the default returnTo. */
const currentSameOriginPath = (): string => {
  if (typeof window === "undefined") {
    return "/";
  }
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
};

/**
 * Starts step-up via a full-page navigation to `/api/auth/step_up`.
 * Does not use the React SDK step-up (that would write the wrong session store).
 */
export const stepUp = (options: ClientStepUpParams): void => {
  if (options.acr == null && options.maxAge == null) {
    throw new Error("stepUp requires acr or maxAge.");
  }
  if (typeof window === "undefined") {
    throw new Error("stepUp can only be called in the browser.");
  }

  const href = buildStepUpRedirectUrl(`${config.apiPath}/${routes.stepUp}`, {
    acr: options.acr,
    maxAge: options.maxAge,
    returnTo: options.returnTo ?? currentSameOriginPath(),
    orgCode: options.orgCode,
  });
  window.location.assign(href);
};

/** Callback / step_up errors that mean another auto-challenge would loop. */
const STEP_UP_TERMINAL_PAGE_ERRORS = new Set([
  "unmet_authentication_requirements",
  "login_required",
  "step_up_not_supported",
]);

const pageHasTerminalStepUpError = (): boolean => {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const error = new URLSearchParams(window.location.search).get("error");
    return (
      error != null && STEP_UP_TERMINAL_PAGE_ERRORS.has(error.toLowerCase())
    );
  } catch {
    return false;
  }
};

/**
 * If `response` is an RFC 9470 step-up challenge, navigate to `/api/auth/step_up`
 * and return `true`. Otherwise return `false`.
 *
 * Does not re-navigate when the current page already shows a terminal step-up
 * error (avoids fetch → 401 → step_up → return → fetch loops). After a
 * successful step-up, retry the API once from your app.
 *
 * CORS APIs must expose `WWW-Authenticate` via `Access-Control-Expose-Headers`.
 */
export const handleStepUpChallenge = async (
  response: Response | StepUpRequiredError,
  options: Omit<ClientStepUpParams, "acr" | "maxAge"> = {},
): Promise<boolean> => {
  const challenge =
    response instanceof StepUpRequiredError
      ? response
      : stepUpRequiredFromResponse(response);

  if (!challenge) {
    return false;
  }

  if (pageHasTerminalStepUpError()) {
    return false;
  }

  stepUp({
    acr: challenge.acr ?? undefined,
    maxAge: challenge.maxAge ?? undefined,
    returnTo: options.returnTo,
    orgCode: options.orgCode,
  });
  return true;
};

export {
  parseStepUpChallenge,
  stepUpRequiredFromResponse,
  StepUpRequiredError,
};
