import { describe, it, expect, vi } from "vitest";

const mockConfig = vi.hoisted(() => ({ isDebugMode: false }));
vi.mock("../config/index", () => ({ config: mockConfig }));

import { RequestQueueManager } from "./workQueue";

describe("RequestQueueManager", () => {
  it("is a singleton", () => {
    expect(RequestQueueManager.getInstance()).toBe(
      RequestQueueManager.getInstance(),
    );
  });

  it("runs tasks one at a time, in order", async () => {
    const queue = RequestQueueManager.getInstance();
    const events: string[] = [];
    const task = (name: string, ms: number) => async () => {
      events.push(`start ${name}`);
      await new Promise((r) => setTimeout(r, ms));
      events.push(`end ${name}`);
      return name;
    };

    const results = await Promise.all([
      queue.enqueue(task("a", 15)),
      queue.enqueue(task("b", 1)),
      queue.enqueue(task("c", 5)),
    ]);

    expect(results).toEqual(["a", "b", "c"]);
    expect(events).toEqual([
      "start a",
      "end a",
      "start b",
      "end b",
      "start c",
      "end c",
    ]);
  });

  it("rejects a failed task and keeps processing the rest", async () => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    const queue = RequestQueueManager.getInstance();

    const failing = queue.enqueue(async () => {
      throw new Error("nope");
    });
    const next = queue.enqueue(async () => "ok");

    await expect(failing).rejects.toThrow("nope");
    await expect(next).resolves.toBe("ok");
  });

  it("logs enqueue and success in debug mode", async () => {
    mockConfig.isDebugMode = true;
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});

    await RequestQueueManager.getInstance().enqueue(async () => 1);

    expect(debug).toHaveBeenCalledWith("enqueue: task added to queue");
    expect(debug).toHaveBeenCalledWith(
      "processQueue: task executed successfully",
    );
    mockConfig.isDebugMode = false;
  });
});
