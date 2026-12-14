import type { AcrValue } from "@kinde/js-utils";

/**
 * Builds `/api/auth/step_up` or `/api/auth/login` URLs with ACR / max_age and
 * an optional return path.
 */
export const buildStepUpRedirectUrl = (
  page: string,
  {
    acr,
    maxAge,
    returnTo,
    orgCode,
    asLogin = false,
  }: {
    acr?: AcrValue;
    maxAge?: number;
    returnTo?: string;
    /** Forwarded so multi-org step-up keeps the current organization. */
    orgCode?: string;
    /** When true, use login query names (`acr_values`) for cold-start login-with-ACR. */
    asLogin?: boolean;
  },
): string => {
  const params = new URLSearchParams();

  if (acr) {
    params.set(asLogin ? "acr_values" : "acr", acr);
  }

  if (maxAge !== undefined) {
    params.set("max_age", String(maxAge));
  }

  if (orgCode) {
    params.set("org_code", orgCode);
  }

  if (returnTo) {
    params.set("post_login_redirect_url", returnTo);
  }

  const query = params.toString();
  return query ? `${page}?${query}` : page;
};
