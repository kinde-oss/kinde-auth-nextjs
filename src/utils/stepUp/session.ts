import type { AcrValue } from "@kinde/js-utils";
import { STEP_UP_SESSION_KEYS } from "../constants";
import { formatAcrValues, formatMaxAge } from "./params";

type SessionManager = {
  getSessionItem: (key: string) => Promise<unknown>;
  setSessionItem: (key: string, value: unknown) => Promise<void> | void;
  removeSessionItem: (key: string) => Promise<void> | void;
};

export type StepUpRequest = {
  acr?: AcrValue;
  maxAge?: number;
  acrValuesParam?: string;
  maxAgeParam?: string;
};

/**
 * Parses and validates `acr` / `max_age` (also accepts `maxAge`) from auth route
 * query params. Throws when the request is empty or invalid.
 */
export const parseStepUpRequest = (searchParams: {
  get: (name: string) => string | null;
}): StepUpRequest => {
  const acrParam = searchParams.get("acr");
  const maxAgeRaw =
    searchParams.get("max_age") ?? searchParams.get("maxAge");

  let acrValuesParam: string | undefined;
  if (acrParam != null && acrParam !== "") {
    acrValuesParam = formatAcrValues(acrParam);
  }

  let maxAgeParam: string | undefined;
  let maxAge: number | undefined;
  if (maxAgeRaw != null && maxAgeRaw !== "") {
    const asNumber = Number(maxAgeRaw);
    // Reject non-numeric input explicitly — formatMaxAge omits NaN.
    if (!Number.isInteger(asNumber) || asNumber < 0) {
      throw new Error(
        `maxAge must be a non-negative integer number of seconds. Received ${maxAgeRaw}.`,
      );
    }
    maxAgeParam = formatMaxAge(asNumber);
    maxAge = asNumber;
  }

  if (!acrValuesParam && maxAgeParam === undefined) {
    throw new Error("stepUp requires acr or maxAge.");
  }

  return {
    acr: (acrValuesParam as AcrValue | undefined) ?? undefined,
    maxAge,
    acrValuesParam,
    maxAgeParam,
  };
};

/** Persists the requested context so the callback can report it on failure. */
export const rememberStepUpRequest = async (
  session: SessionManager,
  request: StepUpRequest,
): Promise<void> => {
  if (request.acrValuesParam) {
    await session.setSessionItem(
      STEP_UP_SESSION_KEYS.acr,
      request.acrValuesParam,
    );
  } else {
    await session.removeSessionItem(STEP_UP_SESSION_KEYS.acr);
  }

  if (request.maxAgeParam !== undefined) {
    await session.setSessionItem(
      STEP_UP_SESSION_KEYS.maxAge,
      request.maxAgeParam,
    );
  } else {
    await session.removeSessionItem(STEP_UP_SESSION_KEYS.maxAge);
  }

  await session.setSessionItem(
    STEP_UP_SESSION_KEYS.startedAt,
    String(Math.floor(Date.now() / 1000)),
  );
};

/** Clears remembered step-up request cookies. */
export const clearStepUpRequest = async (
  session: SessionManager,
): Promise<void> => {
  await session.removeSessionItem(STEP_UP_SESSION_KEYS.acr);
  await session.removeSessionItem(STEP_UP_SESSION_KEYS.maxAge);
  await session.removeSessionItem(STEP_UP_SESSION_KEYS.startedAt);
};

/** Reads remembered ACR / max_age for callback error reporting. */
export const readRememberedStepUpRequest = async (
  session: SessionManager,
): Promise<{ acr: string | null; maxAge: string | null }> => {
  const acr = (await session.getSessionItem(STEP_UP_SESSION_KEYS.acr)) as
    | string
    | null;
  const maxAge = (await session.getSessionItem(
    STEP_UP_SESSION_KEYS.maxAge,
  )) as string | null;
  return { acr: acr ?? null, maxAge: maxAge ?? null };
};

/**
 * Whether callback should enforce post-exchange context for the remembered
 * request.
 *
 * Fail-closed: if markers exist, always enforce (slow MFA must still meet ACR).
 * Abandoned flows clear markers via login / register / createOrg before a new
 * authorize, so leftover cookies do not affect unrelated sign-ins.
 */
export const resolveActiveStepUpRequest = async (
  session: SessionManager,
): Promise<{
  active: boolean;
  remembered: { acr: string | null; maxAge: string | null };
  startedAt: string | null;
}> => {
  const remembered = await readRememberedStepUpRequest(session);
  const startedAt = (await session.getSessionItem(
    STEP_UP_SESSION_KEYS.startedAt,
  )) as string | null;

  const hasMarkers =
    remembered.acr != null ||
    remembered.maxAge != null ||
    startedAt != null;

  if (!hasMarkers) {
    return { active: false, remembered, startedAt: startedAt ?? null };
  }

  return { active: true, remembered, startedAt };
};
