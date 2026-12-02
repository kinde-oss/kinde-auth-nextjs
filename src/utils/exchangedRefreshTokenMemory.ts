/**
 * In-process memory of refresh tokens that are being exchanged or were
 * successfully rotated. Shared by single-flight refresh and the stale-token
 * guard.
 *
 * - **Pending** (exchange started): blocks commit/return of that token so
 *   waiters cannot persist a token mid-rotation.
 * - **Confirmed** (exchange succeeded): stale guard skips terminal promotion
 *   for late STALE on a pre-rotation cookie. Failed flights clear pending
 *   marks so dead tokens can still reach `repeat_stale_terminal`.
 *
 * Best-effort within a single runtime only (middleware vs route handler
 * bundles do not share this map).
 */
type ExchangeEntry = {
  startedAt: number;
  /** Set when the network exchange for this token succeeded. */
  confirmedAt?: number;
};

const recentlyExchangedRefreshTokens = new Map<string, ExchangeEntry>();

/** Align with stale-guard memory so slow pending routes stay covered. */
export const EXCHANGED_MEMORY_TTL_MS = 60_000;

const pruneExchangedMemory = (now: number = Date.now()): void => {
  for (const [token, entry] of recentlyExchangedRefreshTokens) {
    const anchor = entry.confirmedAt ?? entry.startedAt;
    if (now - anchor > EXCHANGED_MEMORY_TTL_MS) {
      recentlyExchangedRefreshTokens.delete(token);
    }
  }
};

/** Mark that an exchange of `token` has started (not yet confirmed). */
export const markRefreshTokenExchangeStarted = (token: string): void => {
  const now = Date.now();
  pruneExchangedMemory(now);
  const existing = recentlyExchangedRefreshTokens.get(token);
  if (existing?.confirmedAt != null) {
    return;
  }
  recentlyExchangedRefreshTokens.set(token, {
    startedAt: existing?.startedAt ?? now,
  });
};

/** Confirm a successful rotation of `token` (IdP accepted the exchange). */
export const markRefreshTokenExchanged = (token: string): void => {
  const now = Date.now();
  pruneExchangedMemory(now);
  const existing = recentlyExchangedRefreshTokens.get(token);
  recentlyExchangedRefreshTokens.set(token, {
    startedAt: existing?.startedAt ?? now,
    confirmedAt: now,
  });
};

/**
 * Drop a pending mark when the exchange failed and never confirmed.
 * No-op if another path already confirmed success.
 */
export const clearRefreshTokenExchangeIfNotConfirmed = (
  token: string,
): void => {
  const existing = recentlyExchangedRefreshTokens.get(token);
  if (!existing || existing.confirmedAt != null) {
    return;
  }
  recentlyExchangedRefreshTokens.delete(token);
};

/** True if exchange started or confirmed — do not persist this token. */
export const wasRefreshTokenExchanged = (token: string): boolean => {
  pruneExchangedMemory();
  const entry = recentlyExchangedRefreshTokens.get(token);
  if (!entry) {
    return false;
  }
  const anchor = entry.confirmedAt ?? entry.startedAt;
  if (Date.now() - anchor > EXCHANGED_MEMORY_TTL_MS) {
    recentlyExchangedRefreshTokens.delete(token);
    return false;
  }
  return true;
};

/**
 * True only after a successful in-process rotation. Used by the stale guard
 * so failed STALE attempts do not block terminal promotion.
 */
export const wasRefreshTokenExchangeConfirmed = (token: string): boolean => {
  pruneExchangedMemory();
  const entry = recentlyExchangedRefreshTokens.get(token);
  if (entry?.confirmedAt == null) {
    return false;
  }
  if (Date.now() - entry.confirmedAt > EXCHANGED_MEMORY_TTL_MS) {
    recentlyExchangedRefreshTokens.delete(token);
    return false;
  }
  return true;
};

export const __resetExchangedRefreshTokenMemoryForTests = (): void => {
  recentlyExchangedRefreshTokens.clear();
};
