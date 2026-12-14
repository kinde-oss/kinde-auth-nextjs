/**
 * Local mirrors of `@kinde/js-utils` step-up param helpers.
 * js-utils@0.33.0 does not export `formatAcrValues` / `formatMaxAge` /
 * `highestAcr` from the package root — keep these in sync with
 * `lib/utils/stepUp/params.ts` in js-utils until they are public.
 */
import type { AcrValue } from "@kinde/js-utils";

const isAcrValue = (value: string): value is AcrValue =>
  value === "mfa" || value === "phr";

/**
 * Highest recognised context in a space-separated `acr_values` string, or null.
 * Mirrors js-utils `highestAcr` (not a public runtime export).
 */
export const highestAcrFromList = (
  acrValues: string | null | undefined,
): AcrValue | null => {
  if (!acrValues) {
    return null;
  }
  const parts = acrValues
    .split(/\s+/)
    .map((part) => part.toLowerCase())
    .filter(isAcrValue);
  if (parts.includes("phr")) {
    return "phr";
  }
  if (parts.includes("mfa")) {
    return "mfa";
  }
  return null;
};

/**
 * Maps `acr` to the `acr_values` query parameter.
 * Mirrors `@kinde/js-utils` (not a public runtime export there).
 */
export const formatAcrValues = (acrValues: unknown): string | undefined => {
  if (acrValues == null || acrValues === "") {
    return undefined;
  }

  const values = Array.isArray(acrValues)
    ? acrValues
    : typeof acrValues === "string"
      ? acrValues.trim().split(/\s+/)
      : [acrValues];
  if (values.length === 0) {
    return undefined;
  }

  const normalized = values.map((value) => {
    if (typeof value !== "string") {
      throw new Error(
        `acrValues must be "mfa" or "phr". Received ${String(value)}.`,
      );
    }
    const lower = value.toLowerCase();
    if (!isAcrValue(lower)) {
      throw new Error(`acrValues must be "mfa" or "phr". Received ${value}.`);
    }
    return lower;
  });

  return normalized.join(" ");
};

/**
 * Maps `maxAge` to the `max_age` query parameter.
 * `0` is sent. Unset / empty / NaN are omitted. Negative or non-integer throws.
 */
export const formatMaxAge = (maxAge: unknown): string | undefined => {
  if (
    maxAge == null ||
    maxAge === "" ||
    (typeof maxAge === "number" && Number.isNaN(maxAge))
  ) {
    return undefined;
  }

  if (typeof maxAge !== "number" || !Number.isInteger(maxAge) || maxAge < 0) {
    throw new Error(
      `maxAge must be a non-negative integer number of seconds. Received ${String(maxAge)}.`,
    );
  }

  return maxAge.toFixed(0);
};
