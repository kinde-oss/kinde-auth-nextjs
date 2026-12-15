import type { AcrValue } from "@kinde/js-utils";

/**
 * Builds `/api/auth/step_up` or `/api/auth/login` URLs with ACR / max_age and
 * an optional return path. Merges into any query already on `page` (e.g.
 * `loginPage=/api/auth/login?connection_id=x`) and preserves a fragment.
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
  const base = "http://kinde.local";
  const absolute = /^https?:\/\//i.test(page);
  let url: URL;
  try {
    url = absolute ? new URL(page) : new URL(page, base);
  } catch {
    url = new URL(page.startsWith("/") ? page : `/${page}`, base);
  }

  if (acr) {
    url.searchParams.set(asLogin ? "acr_values" : "acr", acr);
  }

  if (maxAge !== undefined) {
    url.searchParams.set("max_age", String(maxAge));
  }

  if (orgCode) {
    url.searchParams.set("org_code", orgCode);
  }

  if (returnTo) {
    url.searchParams.set("post_login_redirect_url", returnTo);
  }

  if (absolute) {
    return url.toString();
  }
  return `${url.pathname}${url.search}${url.hash}`;
};
