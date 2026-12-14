/**
 * Shared return-path helpers for step-up / protect / attempt cookies.
 * All reject protocol-relative URLs (`//…`) to avoid open redirects.
 */

/** Query keys that callback appends on step-up failure — must not affect loop-guard matching. */
export const STEP_UP_TRANSIENT_QUERY_KEYS = [
  "error",
  "error_description",
  "acr",
  "max_age",
  "maxAge",
  "state",
] as const;

const isUnsafeRelativePath = (path: string): boolean =>
  path.startsWith("//") ||
  path.includes("\\") ||
  /[\t\n\r]/.test(path);

/**
 * Relative pathname+search only. Rejects `//…`, backslashes, control whitespace,
 * and off-site absolutes when `siteUrl` is provided.
 */
export const toSafeReturnPath = (
  raw: string | null | undefined,
  siteUrl?: string | null,
): string | null => {
  if (!raw) {
    return null;
  }
  if (isUnsafeRelativePath(raw)) {
    return null;
  }
  if (raw.startsWith("/")) {
    return raw;
  }
  try {
    const url = new URL(raw);
    if (siteUrl) {
      if (new URL(siteUrl).origin !== url.origin) {
        return null;
      }
    }
    const path = `${url.pathname}${url.search}`;
    // Same-origin absolutes can still yield `//evil` pathnames.
    if (isUnsafeRelativePath(path)) {
      return null;
    }
    return path;
  } catch {
    return null;
  }
};

/**
 * Canonical route for loop-guard stamp/match only.
 * Strips transient OAuth / step-up error query keys so `/payouts?error=…`
 * matches an attempt stamped as `/payouts`.
 * Do not use this when persisting `post_login_redirect_url` — that would drop
 * legitimate app query params such as `state=pending`.
 */
export const canonicalizeAttemptRoute = (
  pathWithSearch: string | null | undefined,
): string => {
  if (!pathWithSearch || isUnsafeRelativePath(pathWithSearch)) {
    return "/";
  }

  try {
    const base = "http://kinde.local";
    const url = /^https?:\/\//i.test(pathWithSearch)
      ? new URL(pathWithSearch)
      : new URL(
          pathWithSearch.startsWith("/")
            ? pathWithSearch
            : `/${pathWithSearch}`,
          base,
        );

    for (const key of STEP_UP_TRANSIENT_QUERY_KEYS) {
      url.searchParams.delete(key);
    }
    const search = url.searchParams.toString();
    const path = `${url.pathname}${search ? `?${search}` : ""}`;
    return isUnsafeRelativePath(path) ? "/" : path;
  } catch {
    return "/";
  }
};
