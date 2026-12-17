import { describe, it, expect } from "vitest";
import RouterClient from "./RouterClient";

class Bare extends RouterClient {}

describe("RouterClient (abstract)", () => {
  it("cannot be instantiated directly", () => {
    expect(() => new RouterClient()).toThrow(
      "Abstract classes can't be instantiated.",
    );
  });

  it("can be subclassed with default fields", () => {
    const c = new Bare();
    expect(c.clientConfig).toEqual({});
    expect(c.kindeClient).toBeNull();
  });

  it.each([
    ["redirect", () => new Bare().redirect("x")],
    ["json", () => new Bare().json({}, { status: 200 })],
    ["error", () => new Bare().error()],
    ["getUrl", () => new Bare().getUrl()],
    ["getSearchParam", () => new Bare().getSearchParam("k")],
    ["onError", () => new Bare().onError()],
  ])("%s() throws when not implemented", (name, fn) => {
    expect(fn).toThrow(`Method '${name}()' must be implemented.`);
  });
});
