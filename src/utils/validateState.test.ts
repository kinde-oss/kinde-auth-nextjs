import { describe, it, expect } from "vitest";
import validateState from "./validateState";

describe("validateState", () => {
  it.each(["abc123", "a+b/c=", "base64url_-value", "QUJD"])(
    "accepts base64/base64url state %s",
    (state) => {
      expect(validateState(state)).toBe(true);
    },
  );

  it.each(["", "has space", "<script>", "a&b", "a?b", "a\nb"])(
    "rejects unsafe state %j",
    (state) => {
      expect(validateState(state)).toBe(false);
    },
  );
});
