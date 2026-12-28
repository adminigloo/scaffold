import { describe, expect, it } from "vitest";
import { DeadlineError, settleWithLimit, withDeadline } from "../pool.js";

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

describe("settleWithLimit: a fixed number of workers over a list", () => {
  it("never has more than `limit` items in progress, and answers in the list's order", async () => {
    let running = 0;
    let most = 0;
    const settled = await settleWithLimit([30, 5, 20, 1, 10, 2], 2, async (ms, index) => {
      running += 1;
      most = Math.max(most, running);
      await pause(ms);
      running -= 1;
      return `#${index}:${ms}`;
    });
    expect(most).toBe(2);
    expect(settled.map((r) => (r.status === "fulfilled" ? r.value : null))).toEqual(["#0:30", "#1:5", "#2:20", "#3:1", "#4:10", "#5:2"]);
  });

  it("a failing item is settled as rejected and the rest still run", async () => {
    const seen: number[] = [];
    const settled = await settleWithLimit([1, 2, 3, 4], 1, async (n) => {
      seen.push(n);
      if (n === 2) throw new Error("two failed");
      return n * 10;
    });
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(settled[0]).toEqual({ status: "fulfilled", value: 10 });
    expect(settled[1]).toMatchObject({ status: "rejected", reason: expect.objectContaining({ message: "two failed" }) });
    expect(settled[3]).toEqual({ status: "fulfilled", value: 40 });
  });

  it("an empty list settles at once; a limit below one or not a number runs one at a time; Infinity runs all", async () => {
    expect(await settleWithLimit([], 4, async () => 1)).toEqual([]);
    for (const limit of [0, -3, Number.NaN]) {
      let running = 0;
      let most = 0;
      await settleWithLimit([1, 1, 1], limit, async () => {
        running += 1;
        most = Math.max(most, running);
        await pause(1);
        running -= 1;
      });
      expect(most).toBe(1);
    }
    let running = 0;
    let most = 0;
    await settleWithLimit([1, 1, 1, 1], Number.POSITIVE_INFINITY, async () => {
      running += 1;
      most = Math.max(most, running);
      await pause(1);
      running -= 1;
    });
    expect(most).toBe(4);
  });

  it("a worker that throws before its first await is settled as rejected too", async () => {
    const settled = await settleWithLimit([1], 1, ((): Promise<number> => {
      throw new Error("sync");
    }) as () => Promise<number>);
    expect(settled[0]).toMatchObject({ status: "rejected" });
  });
});

describe("withDeadline: a signal that fires, and a promise that stops waiting", () => {
  it("passes the answer through when the work is in time", async () => {
    await expect(withDeadline(200, async () => "in time")).resolves.toBe("in time");
  });

  it("rejects with DeadlineError at the deadline and aborts the signal with it, even if the work ignores the signal", async () => {
    let heard: AbortSignal | null = null;
    const started = Date.now();
    const error = await withDeadline(20, async (signal) => {
      heard = signal;
      await pause(300);
      return "too late";
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DeadlineError);
    expect((error as DeadlineError).ms).toBe(20);
    expect(Date.now() - started).toBeLessThan(250);
    expect(heard!.aborted).toBe(true);
    expect(heard!.reason).toBe(error);
  });

  it("the work's own failure comes through as it was, async or thrown at once", async () => {
    await expect(withDeadline(200, async () => Promise.reject(new Error("provider down")))).rejects.toThrow("provider down");
    await expect(
      withDeadline(200, () => {
        throw new Error("threw at once");
      }),
    ).rejects.toThrow("threw at once");
  });
});
