// Runs registered jobs on their own loops. A job never overlaps itself; a failing or slow job
// never stops another; every failure and every run slower than its interval is logged with timing.

import { errorMessage, type Logger, sleep } from "./index.ts";

/** Recurring background work. `run` gets a signal that aborts on shutdown. */
export type Job = {
  readonly name: string;
  /** Pause between the end of one run and the start of the next (runs never overlap). */
  readonly intervalMs: number;
  run(signal: AbortSignal): Promise<void>;
};

export type JobRunner = {
  /** Stops scheduling, aborts running jobs, and waits for them to return. */
  stop(): Promise<void>;
};

export function startJobs(jobs: readonly Job[], logger: Logger): JobRunner {
  const names = new Set(jobs.map((job) => job.name));
  if (names.size !== jobs.length) throw new Error("job names must be unique");

  const controller = new AbortController();
  const loops = jobs.map((job) => loop(job, logger.child({ job: job.name }), controller.signal));
  return {
    async stop() {
      controller.abort(new Error("shutting down"));
      await Promise.all(loops);
    },
  };
}

async function loop(job: Job, logger: Logger, signal: AbortSignal): Promise<void> {
  let failures = 0;
  // Read through a function: the signal flips asynchronously, which flow analysis cannot see.
  const aborted = () => signal.aborted;
  while (!aborted()) {
    const started = performance.now();
    try {
      await job.run(signal);
      if (failures > 0) logger.info("job recovered", { after_failures: failures });
      failures = 0;
    } catch (error) {
      if (aborted()) break;
      failures++;
      logger.warn("job failed", { error: errorMessage(error), failures, ms: elapsed(started) });
    }
    const ms = elapsed(started);
    if (ms > job.intervalMs) logger.warn("job slow", { ms, interval_ms: job.intervalMs });
    await sleep(job.intervalMs, signal).catch(() => {}); // stop() ends the wait early
  }
}

const elapsed = (started: number) => Math.round(performance.now() - started);
