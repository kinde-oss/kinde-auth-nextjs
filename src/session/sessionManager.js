import { isAppRouter } from "../utils/isAppRouter";
import { config } from "../config/index";
import {
  TWENTY_NINE_DAYS,
  MAX_COOKIE_LENGTH,
  GLOBAL_COOKIE_OPTIONS,
} from "../utils/constants";
import { isKindeSessionCookieName } from "../utils/isKindeSessionCookieName";
import { splitString } from "@kinde-oss/kinde-auth-react/utils";
import { destr } from "destr";
import * as cookie from "cookie";

/**
 * next/headers does not exist on Next 12. Load it only when cookies() is used
 * so pages-router evaluation does not resolve the module.
 * @returns {Promise<(...args: unknown[]) => unknown>}
 */
async function loadNextCookies() {
  try {
    const { cookies } = await import("next/headers");
    return cookies;
  } catch {
    throw new Error(
      "Kinde: Failed to read cookies (are you using a Next.js version prior to 13?)",
    );
  }
}

/**
 *
 * @param {import('next').NextApiRequest} [req]
 * @param {import('next').NextApiResponse | import('next').NextResponse} [res]
 * @param {Object} [options]
 * @param {boolean} [options.persistent=true]
 * @returns {Promise<import('@kinde-oss/kinde-typescript-sdk').SessionManager>}
 */
export const sessionManager = async (
  req,
  res,
  options = { persistent: true },
) => {
  const { persistent = true } = options;

  if (!req) {
    const cookies = await loadNextCookies();
    const cookieStore = await cookies();
    return appRouterSessionManager(cookieStore, persistent);
  }

  if (isAppRouter(req)) {
    const cookies = await loadNextCookies();
    const cookieStore = await cookies(req, res);
    return appRouterSessionManager(cookieStore, persistent);
  } else {
    return pageRouterSessionManager(req, res, persistent);
  }
};

/**
 *
 * @param {import("next/dist/server/web/spec-extension/adapters/request-cookies").ReadonlyRequestCookies} cookieStore
 * @param {boolean} [persistent=true]
 * @returns {import('@kinde-oss/kinde-typescript-sdk').SessionManager}
 */
export const appRouterSessionManager = (cookieStore, persistent = true) => {
  const sessionState = { persistent };

  return {
    get persistent() {
      return sessionState.persistent;
    },
    set persistent(value) {
      sessionState.persistent = value;
    },
    /**
     *
     * @param {string} itemKey
     * @returns {Promise<string | object | null>}
     */
    getSessionItem: (itemKey) => {
      const item = cookieStore.get(itemKey);
      if (!item) return null;
      let itemValue = "";
      try {
        let index = 0;
        let key = `${String(itemKey)}${index === 0 ? "" : index}`;
        while (cookieStore.has(key)) {
          itemValue += cookieStore.get(key).value;
          index++;
          key = `${String(itemKey)}${index === 0 ? "" : index}`;
        }
        return destr(itemValue);
      } catch (error) {
        if (config.isDebugMode)
          console.error("Failed to parse session item app router:", error);
        return itemValue || item.value;
      }
    },
    /**
     *
     * @param {string} itemKey
     * @param {any} itemValue
     * @returns {Promise<void>}
     */
    setSessionItem: (itemKey, itemValue) => {
      cookieStore
        .getAll()
        .map((c) => c.name)
        .forEach((key) => {
          if (key.startsWith(`${String(itemKey)}`)) {
            cookieStore.delete(key);
          }
        });
      if (itemValue !== undefined) {
        const itemValueString =
          typeof itemValue === "object" ? JSON.stringify(itemValue) : itemValue;
        splitString(itemValueString, MAX_COOKIE_LENGTH).forEach(
          (value, index) => {
            cookieStore.set(itemKey + (index === 0 ? "" : index), value, {
              maxAge: sessionState.persistent ? TWENTY_NINE_DAYS : undefined,
              domain: config.cookieDomain ? config.cookieDomain : undefined,
              ...GLOBAL_COOKIE_OPTIONS,
            });
          },
        );
      }
    },
    /**
     *
     * @param {string} itemKey
     * @returns {Promise<void>}
     */
    removeSessionItem: (itemKey) => {
      cookieStore
        .getAll()
        .map((c) => c.name)
        .forEach((key) => {
          if (key.startsWith(`${String(itemKey)}`)) {
            cookieStore.delete(key);
          }
        });
    },
    /**
     * @returns {Promise<void>}
     */
    destroySession: () => {
      cookieStore
        .getAll()
        .map((c) => c.name)
        .forEach((key) => {
          if (isKindeSessionCookieName(key)) {
            cookieStore.set(key, "", {
              domain: config.cookieDomain ? config.cookieDomain : undefined,
              maxAge: 0,
              ...GLOBAL_COOKIE_OPTIONS,
            });
          }
        });
    },
  };
};

/**
 *
 * @param {import('next/types').NextApiRequest} req
 * @param {import('next').NextApiResponse} [res]
 * @param {boolean} [persistent=true]
 * @returns {import('@kinde-oss/kinde-typescript-sdk').SessionManager}
 */
export const pageRouterSessionManager = (req, res, persistent = true) => {
  const sessionState = { persistent };

  return {
    get persistent() {
      return sessionState.persistent;
    },
    set persistent(value) {
      sessionState.persistent = value;
    },
    /**
     *
     * @param {string} itemKey
     * @returns {Promise<string | undefined>}
     */
    getSessionItem: (itemKey) => {
      const itemValue = req.cookies[itemKey];
      if (!itemValue) return undefined;
      try {
        let itemValueString = "";
        let index = 0;
        let key = `${String(itemKey)}${index === 0 ? "" : index}`;
        while (req.cookies[key]) {
          itemValueString += req.cookies[key];
          index++;
          key = `${String(itemKey)}${index === 0 ? "" : index}`;
        }
        try {
          const jsonValue = JSON.parse(itemValueString);
          if (typeof jsonValue === "object") {
            return jsonValue;
          }
        } catch (err) {
          if (config.isDebugMode)
            console.error("Failed to parse session item:", err);
        }
        return itemValueString;
      } catch (error) {
        if (config.isDebugMode)
          console.error("Failed to read session item:", error);
        return itemValue;
      }
    },

    /**
     *
     * @param {string} itemKey
     * @param {any} itemValue
     * @returns {Promise<void>}
     */
    setSessionItem: async (itemKey, itemValue) => {
      let cookies = res?.getHeader("Set-Cookie") || [];

      if (!Array.isArray(cookies)) {
        cookies = [cookies.toString()];
      }

      if (req.cookies[itemKey] !== undefined) {
        cookies.push(
          cookie.serialize(itemKey, "", {
            domain: config.cookieDomain ? config.cookieDomain : undefined,
            maxAge: -1,
            ...GLOBAL_COOKIE_OPTIONS,
          }),
        );
      }

      if (itemValue !== undefined) {
        const itemValueString =
          typeof itemValue === "object" ? JSON.stringify(itemValue) : itemValue;
        const chunks = splitString(itemValueString, MAX_COOKIE_LENGTH);

        // Expire chunk cookies left over from a previous, longer value,
        // otherwise getSessionItem would append them to the new value.
        const staleChunkCookies = [];
        for (
          let index = chunks.length;
          req.cookies[`${itemKey}${index}`] !== undefined;
          index++
        ) {
          staleChunkCookies.push(
            cookie.serialize(`${itemKey}${index}`, "", {
              domain: config.cookieDomain ? config.cookieDomain : undefined,
              maxAge: -1,
              ...GLOBAL_COOKIE_OPTIONS,
            }),
          );
        }

        res?.setHeader(
          "Set-Cookie",
          [
            ...(cookies.filter((cookie) => !cookie.startsWith(`${itemKey}`)) ||
              []),
            ...staleChunkCookies,
            ...chunks.map((value, index) => {
              return cookie.serialize(
                itemKey + (index === 0 ? "" : index),
                value,
                {
                  domain: config.cookieDomain ? config.cookieDomain : undefined,
                  ...GLOBAL_COOKIE_OPTIONS,
                  maxAge: sessionState.persistent
                    ? TWENTY_NINE_DAYS
                    : undefined,
                },
              );
            }),
          ],
          {
            domain: config.cookieDomain ? config.cookieDomain : undefined,
            ...GLOBAL_COOKIE_OPTIONS,
            maxAge: sessionState.persistent ? TWENTY_NINE_DAYS : undefined,
          },
        );
      }
    },
    /**
     *
     * @param {string} itemKey
     * @returns {Promise<void>}
     */
    removeSessionItem: async (itemKey) => {
      let cookies = res?.getHeader("Set-Cookie") || [];
      if (!Array.isArray(cookies)) {
        cookies = [cookies.toString()];
      }

      if (req.cookies[itemKey] !== undefined) {
        cookies.push(
          cookie.serialize(itemKey, "", {
            domain: config.cookieDomain ? config.cookieDomain : undefined,
            maxAge: -1,
            ...GLOBAL_COOKIE_OPTIONS,
          }),
        );
      }

      res?.setHeader("Set-Cookie", [
        ...cookies.map((c) => {
          if (c.startsWith(`${itemKey}`)) {
            return cookie.serialize(c.split("=")[0], "", {
              domain: config.cookieDomain ? config.cookieDomain : undefined,
              maxAge: -1,
              ...GLOBAL_COOKIE_OPTIONS,
            });
          } else {
            return c;
          }
        }),
      ]);
    },

    destroySession: async () => {
      let cookies = res?.getHeader("Set-Cookie") || [];
      if (!Array.isArray(cookies)) {
        cookies = [cookies.toString()];
      }

      // Names from the request plus any Kinde cookies already queued on this
      // response (e.g. setSessionItem earlier in the same handler).
      const namesToClear = new Set(
        Object.keys(req.cookies).filter((name) =>
          isKindeSessionCookieName(name),
        ),
      );
      cookies.forEach((headerValue) => {
        const cookieName = String(headerValue).split("=")[0];
        if (isKindeSessionCookieName(cookieName)) {
          namesToClear.add(cookieName);
        }
      });

      // Drop live Kinde Set-Cookie values so they cannot outrank Max-Age=-1.
      const retainedHeaders = cookies.filter((headerValue) => {
        const cookieName = String(headerValue).split("=")[0];
        return !isKindeSessionCookieName(cookieName);
      });

      const clearingCookies = [...namesToClear].map((name) =>
        cookie.serialize(name.split("=")[0], "", {
          domain: config.cookieDomain ? config.cookieDomain : undefined,
          maxAge: -1,
          ...GLOBAL_COOKIE_OPTIONS,
        }),
      );

      res?.setHeader("Set-Cookie", [...retainedHeaders, ...clearingCookies]);
    },
  };
};
