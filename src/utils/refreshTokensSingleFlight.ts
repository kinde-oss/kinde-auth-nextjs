import {
  KindeSDKError,
  KindeSDKErrorCode,
  OAuth2CodeExchangeResponse,
  SessionManager,
} from "@kinde-oss/kinde-typescript-sdk";
import { jwtDecoder } from "@kinde/jwt-decoder";
import { validateToken } from "@kinde/jwt-validator";
import { kindeClient } from "../session/kindeServerClient";
import { config } from "../config";
import { isTokenExpired } from "./jwt/validation";
import {
  clearRefreshTokenExchangeIfNotConfirmed,
  markRefreshTokenExchangeStarted,
  markRefreshTokenExchanged,
  wasRefreshTokenExchanged,
  __resetExchangedRefreshTokenMemoryForTests,
} from "./exchangedRefreshTokenMemory";
import { tagRefreshErrorWithFlightId } from "./staleRefreshTokenGuard";

type InFlightRefresh = {
  promise: Promise<OAuth2CodeExchangeResponse>;
  refs: number;
  flightId: string;
  /** Set when the shared network call resolves successfully. */
  resolvedTokens?: OAuth2CodeExchangeResponse;
};

type CachedRefreshResult = {
  tokens: OAuth2CodeExchangeResponse;
  expiresAt: number;
};

/**
 * In-process single-flight map keyed by the refresh token being exchanged.
 *
 * Best-effort within a single runtime only: Next.js middleware and route
 * handlers ship as separate bundles with separate module state, so middleware
 * + `/api/auth/setup` do not share this map. Cross-runtime races still rely on
 * SDK `STALE_REFRESH_TOKEN`, the short TTL cache below (per runtime), and
 * client/setup retry behaviour.
 *
 * Entries stay registered until every waiter finishes (including optional
 * session commit). Successful results stay cached under the old refresh token
 * for a few seconds so late arrivals with the pre-rotation cookie reuse the
 * winner's tokens instead of exchanging an already-rotated token.
 *
 * The shared call always uses commitToSession=false so waiters are not tied to
 * another request's session manager. Callers that need persistence commit after.
 */
const inFlightByRefreshToken = new Map<string, InFlightRefresh>();
const recentSuccessByRefreshToken = new Map<string, CachedRefreshResult>();
const SUCCESS_CACHE_TTL_MS = 5_000;
let flightIdCounter = 0;

const asRefreshTokenKey = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/**
 * Mirrors SDK commitTokensToSession: validate access/id tokens, confirm the
 * session still holds the flight's refresh token and the returned token has
 * not been exchanged, apply ksp.persistent, then write. Used when
 * commitToSession=true after a shared commitToSession=false network refresh.
 */
const commitTokensToSessionManager = async (
  session: SessionManager,
  tokens: OAuth2CodeExchangeResponse,
  expectedRefreshToken?: string | null,
): Promise<void> => {
  const assertAccessOrIdValid = async (
    type: "access_token" | "id_token",
    token: string | undefined,
  ): Promise<void> => {
    if (!token) {
      return;
    }

    try {
      const validation = await validateToken({
        token,
        domain: config.issuerURL,
      });
      if (!validation.valid) {
        throw new Error(validation.message || `Invalid ${type}`);
      }
      if (isTokenExpired(token)) {
        throw new Error(`${type} is expired`);
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : `Attempting to commit invalid ${type} token`;
      throw new KindeSDKError(
        KindeSDKErrorCode.INVALID_TOKEN_MEMORY_COMMIT,
        `Attempting to commit invalid ${type} token to memory: ${message}`,
      );
    }
  };

  // Validate before any writes so a bad access/id token cannot partially
  // persist a rotated refresh token.
  await Promise.all([
    assertAccessOrIdValid("access_token", tokens.access_token),
    assertAccessOrIdValid("id_token", tokens.id_token),
  ]);

  // Skip if a successor already exchanged the returned refresh token (R1), or
  // if this session moved past the flight key (R0) while we validated.
  if (tokens.refresh_token && wasRefreshTokenExchanged(tokens.refresh_token)) {
    if (config.isDebugMode) {
      console.debug(
        "refreshTokensSingleFlight: skipping commit; returned refresh token already exchanged",
      );
    }
    return;
  }

  if (expectedRefreshToken) {
    const current = await session.getSessionItem("refresh_token");
    if (current !== expectedRefreshToken) {
      if (config.isDebugMode) {
        console.debug(
          "refreshTokensSingleFlight: skipping commit; session refresh token changed",
        );
      }
      return;
    }
  }

  // Only mutate persistence after we know we will commit.
  const payload = jwtDecoder<{ ksp?: { persistent?: boolean } }>(
    tokens.access_token,
  );
  if (payload) {
    session.persistent = payload.ksp?.persistent ?? true;
  }

  // Final exchanged check immediately before writes (successor may have started
  // exchanging R1 after the session-key re-read above).
  if (tokens.refresh_token && wasRefreshTokenExchanged(tokens.refresh_token)) {
    if (config.isDebugMode) {
      console.debug(
        "refreshTokensSingleFlight: skipping commit; returned refresh token exchanged before write",
      );
    }
    return;
  }

  await Promise.all([
    tokens.access_token
      ? session.setSessionItem("access_token", tokens.access_token)
      : session.removeSessionItem("access_token"),
    tokens.id_token
      ? session.setSessionItem("id_token", tokens.id_token)
      : session.removeSessionItem("id_token"),
    tokens.refresh_token
      ? session.setSessionItem("refresh_token", tokens.refresh_token)
      : session.removeSessionItem("refresh_token"),
  ]);
};

const releaseInFlight = (key: string, flight: InFlightRefresh): void => {
  flight.refs -= 1;
  if (flight.refs <= 0 && inFlightByRefreshToken.get(key) === flight) {
    inFlightByRefreshToken.delete(key);
  }
};

const pruneExpiredSuccessCache = (now: number = Date.now()): void => {
  for (const [cacheKey, entry] of recentSuccessByRefreshToken) {
    if (now > entry.expiresAt) {
      recentSuccessByRefreshToken.delete(cacheKey);
    }
  }
};

/**
 * Mark `exchangedRefreshToken` as spent and drop success-cache / resolved
 * in-flight entries that *returned* it, so late arrivals never reuse it.
 * Waiters that already hold a flight reference keep it; releaseInFlight only
 * deletes when the map still points at that same flight object.
 */
const invalidateCacheEntriesForExchangedToken = (
  exchangedRefreshToken: string,
): void => {
  // Pending only — confirm on successful resolve so failed STALE attempts do
  // not block stale-guard terminal promotion for dead tokens.
  markRefreshTokenExchangeStarted(exchangedRefreshToken);

  for (const [cacheKey, entry] of recentSuccessByRefreshToken) {
    if (entry.tokens.refresh_token === exchangedRefreshToken) {
      recentSuccessByRefreshToken.delete(cacheKey);
    }
  }
  for (const [flightKey, flight] of inFlightByRefreshToken) {
    if (flight.resolvedTokens?.refresh_token !== exchangedRefreshToken) {
      continue;
    }
    if (inFlightByRefreshToken.get(flightKey) === flight) {
      inFlightByRefreshToken.delete(flightKey);
    }
  }
};

const getCachedSuccess = (key: string): OAuth2CodeExchangeResponse | null => {
  pruneExpiredSuccessCache();
  const cached = recentSuccessByRefreshToken.get(key);
  if (!cached) {
    return null;
  }
  if (Date.now() > cached.expiresAt) {
    recentSuccessByRefreshToken.delete(key);
    return null;
  }
  return cached.tokens;
};

const cacheSuccess = (
  key: string,
  tokens: OAuth2CodeExchangeResponse,
): void => {
  const now = Date.now();
  pruneExpiredSuccessCache(now);
  recentSuccessByRefreshToken.set(key, {
    tokens,
    expiresAt: now + SUCCESS_CACHE_TTL_MS,
  });
};

/**
 * True when a refresh of `refreshToken` can be answered without a network call:
 * this process is exchanging it now, or did in the last few seconds.
 */
export const hasInProcessRefresh = (refreshToken: string): boolean =>
  inFlightByRefreshToken.has(refreshToken) ||
  getCachedSuccess(refreshToken) !== null;

type HeldFlight = { key: string; flight: InFlightRefresh };

/**
 * Ensure callers never observe a refresh token this process has already
 * exchanged (including commitToSession=false joiners such as middleware).
 * Prefer the successor cache/flight (R1→R2); if neither exists, throw a
 * non-terminal TypeError so callers keep existing cookies instead of
 * persisting a spent token.
 */
const resolveToUnspentTokens = async (
  tokens: OAuth2CodeExchangeResponse,
  heldFlights: HeldFlight[],
): Promise<OAuth2CodeExchangeResponse> => {
  let current = tokens;
  const seen = new Set<string>();

  while (
    current.refresh_token &&
    wasRefreshTokenExchanged(current.refresh_token)
  ) {
    const spent = current.refresh_token;
    if (seen.has(spent)) {
      throw new TypeError(
        "refreshTokensSingleFlight: refresh token already exchanged",
      );
    }
    seen.add(spent);

    const cached = getCachedSuccess(spent);
    if (cached) {
      if (config.isDebugMode) {
        console.debug(
          "refreshTokensSingleFlight: replacing spent refresh result with successor cache",
        );
      }
      current = cached;
      continue;
    }

    const successor = inFlightByRefreshToken.get(spent);
    if (successor) {
      if (config.isDebugMode) {
        console.debug(
          "refreshTokensSingleFlight: joining successor flight for spent refresh token",
        );
      }
      successor.refs += 1;
      heldFlights.push({ key: spent, flight: successor });
      try {
        current = await successor.promise;
      } catch (error) {
        throw error;
      }
      continue;
    }

    if (config.isDebugMode) {
      console.debug(
        "refreshTokensSingleFlight: refusing spent refresh token; no successor result",
      );
    }
    throw new TypeError(
      "refreshTokensSingleFlight: refresh token already exchanged",
    );
  }

  return current;
};

export const refreshTokensSingleFlight = async (
  session: SessionManager,
  commitToSession: boolean = true,
): Promise<OAuth2CodeExchangeResponse> => {
  let key = asRefreshTokenKey(await session.getSessionItem("refresh_token"));

  // Confirm the key immediately before cache/flight/network work so we register
  // under the token the SDK will re-read and exchange (one re-read only).
  if (key) {
    const confirmed = asRefreshTokenKey(
      await session.getSessionItem("refresh_token"),
    );
    if (confirmed !== key) {
      if (config.isDebugMode) {
        console.debug(
          "refreshTokensSingleFlight: refresh token changed before flight; adopting current key",
        );
      }
      key = confirmed;
    }
  }

  const runNetworkRefresh = (): Promise<OAuth2CodeExchangeResponse> =>
    kindeClient.refreshTokens(session, false);

  let tokens: OAuth2CodeExchangeResponse;
  const heldFlights: HeldFlight[] = [];

  if (!key) {
    // The SDK would send the literal text "null" or "undefined" as the refresh
    // token. Report what Kinde's invalid_grant reply to that is reported as, so
    // callers treat the session as they already do, without the request.
    throw new KindeSDKError(
      KindeSDKErrorCode.STALE_REFRESH_TOKEN,
      "No refresh token in the session",
    );
  } else {
    // This key is being exchanged — mark it spent and drop predecessors that
    // returned it so late waiters cannot commit or reuse it.
    invalidateCacheEntriesForExchangedToken(key);

    const cached = getCachedSuccess(key);
    if (cached) {
      if (config.isDebugMode) {
        console.debug(
          "refreshTokensSingleFlight: serving cached refresh result for rotated token",
        );
      }
      tokens = cached;
    } else {
      let flight = inFlightByRefreshToken.get(key) ?? null;
      if (!flight) {
        if (config.isDebugMode) {
          console.debug("refreshTokensSingleFlight: starting refresh");
        }
        const flightKey = key;
        const flightId = `rf-${++flightIdCounter}-${Date.now()}`;
        let pending!: InFlightRefresh;
        const promise = runNetworkRefresh()
          .then((result) => {
            pending.resolvedTokens = result;
            markRefreshTokenExchanged(flightKey);
            cacheSuccess(flightKey, result);
            return result;
          })
          .catch((error) => {
            // Failed flights must not block retries or falsely look "rotated".
            clearRefreshTokenExchangeIfNotConfirmed(flightKey);
            if (inFlightByRefreshToken.get(flightKey)?.promise === promise) {
              inFlightByRefreshToken.delete(flightKey);
            }
            throw tagRefreshErrorWithFlightId(error, flightId);
          });
        pending = { promise, refs: 0, flightId };
        flight = pending;
        inFlightByRefreshToken.set(flightKey, flight);
      } else if (config.isDebugMode) {
        console.debug(
          "refreshTokensSingleFlight: joining in-flight refresh for session",
        );
      }

      flight.refs += 1;
      heldFlights.push({ key, flight });
      try {
        tokens = await flight.promise;
      } catch (error) {
        for (const held of heldFlights) {
          releaseInFlight(held.key, held.flight);
        }
        throw error;
      }
    }
  }

  try {
    // Upgrade spent results before commit/return so middleware cookie writes
    // and session commits never persist an already-exchanged refresh token.
    tokens = await resolveToUnspentTokens(tokens, heldFlights);

    if (commitToSession) {
      await commitTokensToSessionManager(session, tokens, key);
      // validateToken awaits — a successor may exchange during that window.
      const afterCommit = await resolveToUnspentTokens(tokens, heldFlights);
      if (afterCommit.refresh_token !== tokens.refresh_token) {
        tokens = afterCommit;
        // Gate on the session's *current* refresh token (R0 if first commit
        // skipped, R1 if it wrote), not the original flight key — otherwise a
        // successful first commit blocks persisting successor R2.
        const sessionKey = asRefreshTokenKey(
          await session.getSessionItem("refresh_token"),
        );
        await commitTokensToSessionManager(session, tokens, sessionKey);
      }
    }
    return tokens;
  } finally {
    for (const held of heldFlights) {
      releaseInFlight(held.key, held.flight);
    }
  }
};

/** Test helper — clears in-flight map and success cache between cases. */
export const __resetRefreshTokensSingleFlightForTests = (): void => {
  inFlightByRefreshToken.clear();
  recentSuccessByRefreshToken.clear();
  __resetExchangedRefreshTokenMemoryForTests();
  flightIdCounter = 0;
};
