/**
 * PACING FOR THE AI STEP. Two small tools, no dependency:
 *
 *   settleWithLimit  work through a list with a fixed number of workers, and
 *                    get one settled result back per item, in list order
 *   withDeadline     give one piece of work an AbortSignal that fires after a
 *                    number of milliseconds, and stop waiting for it then
 *
 * The engine uses them so an upload's model calls never pile up and a call
 * that hangs can't hold an upload's claim forever.
 */

/** Thrown by `withDeadline` when the time ran out before the work finished. */
export class DeadlineError extends Error {
  readonly ms: number;
  constructor(ms: number) {
    super(`No answer within ${ms} ms`);
    this.name = "DeadlineError";
    this.ms = ms;
  }
}

/**
 * Run `work` on every item, with at most `limit` items in progress at once.
 * `limit` workers start together; each one takes the next item nobody has
 * started yet, and stops when the list runs out. Nothing is cancelled when an
 * item fails: every item runs, and the answer holds one settled result per
 * item in the items' own order.
 */
export async function settleWithLimit<Item, Out>(
  items: readonly Item[],
  limit: number,
  work: (item: Item, index: number) => Promise<Out>,
): Promise<PromiseSettledResult<Out>[]> {
  const settled: PromiseSettledResult<Out>[] = new Array<PromiseSettledResult<Out>>(items.length);
  // A limit below one, or not a number, still makes progress: one worker.
  const workers = Number.isNaN(limit) || limit < 1 ? 1 : Math.max(1, Math.min(items.length, Math.floor(limit)));
  let cursor = 0;

  async function drain(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        settled[index] = { status: "fulfilled", value: await work(items[index] as Item, index) };
      } catch (error) {
        settled[index] = { status: "rejected", reason: error };
      }
    }
  }

  await Promise.all(Array.from({ length: workers }, () => drain()));
  return settled;
}

/**
 * Start `work` with a signal that aborts after `ms`, and settle with its
 * answer or, once the time is up, with a `DeadlineError` (also the signal's
 * abort reason). Work that ignores the signal is no longer waited for; its
 * late answer, or late failure, is dropped.
 */
export function withDeadline<Out>(ms: number, work: (signal: AbortSignal) => Promise<Out>): Promise<Out> {
  const controller = new AbortController();
  return new Promise<Out>((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      const late = new DeadlineError(ms);
      controller.abort(late);
      reject(late);
    }, Math.max(0, ms));
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      settle();
    };
    let started: Promise<Out>;
    try {
      started = Promise.resolve(work(controller.signal));
    } catch (error) {
      finish(() => reject(error));
      return;
    }
    started.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}
