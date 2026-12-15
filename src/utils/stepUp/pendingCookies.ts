/**
 * Read cookie values that were written to the Pages Router response
 * `Set-Cookie` header in this request. `pageRouterSessionManager.getSessionItem`
 * only reads `req.cookies`, so post-exchange tokens are invisible until the
 * next request — callback step-up validation must use this instead.
 */

const setCookieList = (
  header: number | string | string[] | undefined,
): string[] => {
  if (header == null) {
    return [];
  }
  if (Array.isArray(header)) {
    return header.map(String);
  }
  return [String(header)];
};

/**
 * Reassemble a (possibly chunked) session cookie from pending Set-Cookie
 * headers: `access_token`, `access_token1`, …
 * Returns `undefined` when no pending write exists for `name`.
 * Returns `""` when the cookie was cleared (empty value / Max-Age expiry).
 */
export const readPendingSessionCookie = (
  setCookieHeader: number | string | string[] | undefined,
  name: string,
): string | undefined => {
  const lines = setCookieList(setCookieHeader);
  if (lines.length === 0) {
    return undefined;
  }

  let combined = "";
  let found = false;
  let index = 0;
  for (;;) {
    const key = `${name}${index === 0 ? "" : index}`;
    let chunk: string | undefined;
    // Last write for this key wins (later Set-Cookie lines override).
    for (const line of lines) {
      if (line.startsWith(`${key}=`)) {
        chunk = line.slice(key.length + 1).split(";")[0];
      }
    }
    if (chunk === undefined) {
      break;
    }
    found = true;
    combined += chunk;
    index += 1;
  }

  if (!found) {
    return undefined;
  }
  return combined;
};

type PagesResponse = {
  getHeader?: (name: string) => number | string | string[] | undefined;
};

/**
 * Prefer tokens written this request (Pages Set-Cookie), else sessionManager
 * (App Router cookies() reflects writes).
 */
export const readSessionTokenAfterExchange = async (
  session: {
    getSessionItem: (key: string) => Promise<unknown>;
  },
  key: "access_token" | "id_token" | "refresh_token",
  pagesRes?: PagesResponse | null,
): Promise<string | null> => {
  if (pagesRes?.getHeader) {
    const pending = readPendingSessionCookie(
      pagesRes.getHeader("Set-Cookie"),
      key,
    );
    if (pending !== undefined) {
      return pending || null;
    }
  }

  const fromSession = await session.getSessionItem(key);
  return typeof fromSession === "string" && fromSession ? fromSession : null;
};
