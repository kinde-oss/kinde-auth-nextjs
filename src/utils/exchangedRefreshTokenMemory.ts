/**
 * In-process memory of refresh tokens that have been (or are being) exchanged.
 * Shared by single-flight refresh and the stale-token guard so a late STALE
 * for a token this runtime already rotated does not promote to terminal logout.
 *
 * Best-effort within a single runtime only (middleware vs route handler
 * bundles do not share this map).
 */
const recentlyExchangedRefreshTokens = new Map<string, number>();

/** Align with stale-guard memory so slow pending routes stay covered. */
export const EXCHANGED_MEMORY_TTL_MS = 60_000;

const pruneExchangedMemory = (now: number = Date.now()): void => {
  for (const [token, exchangedAt] of recentlyExchangedRefreshTokens) {
    if (now - exchangedAt > EXCHANGED_MEMORY_TTL_MS) {
      recentlyExchangedRefreshTokens.delete(token);
    }
  }
};

export const markRefreshTokenExchanged = (token: string): void => {
  const now = Date.now();
  pruneExchangedMemory(now);
  recentlyExchangedRefreshTokens.set(token, now);
};

export const wasRefreshTokenExchanged = (token: string): boolean => {
  pruneExchangedMemory();
  const exchangedAt = recentlyExchangedRefreshTokens.get(token);
  if (exchangedAt == null) {
    return false;
  }
  if (Date.now() - exchangedAt > EXCHANGED_MEMORY_TTL_MS) {
    recentlyExchangedRefreshTokens.delete(token);
    return false;
  }
  return true;
};

export const __resetExchangedRefreshTokenMemoryForTests = (): void => {
  recentlyExchangedRefreshTokens.clear();
};
