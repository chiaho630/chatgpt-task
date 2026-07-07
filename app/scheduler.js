import { db } from "./database.js";
import { utcNowIso, toNaiveIso } from "./models.js";

/** Simple async FIFO queue (in-memory — simulates SQS for the prototype). */
class AsyncQueue {
  #items = [];
  #waiters = [];

  push(item) {
    if (this.#waiters.length > 0) {
      const resolve = this.#waiters.shift();
      resolve(item);
    } else {
      this.#items.push(item);
    }
  }

  pull() {
    if (this.#items.length > 0) {
      return Promise.resolve(this.#items.shift());
    }
    return new Promise((resolve) => this.#waiters.push(resolve));
  }
}

export const jobQueue = new AsyncQueue();

/** Convert scheduled time to time bucket — used as DB partition key. */
export function getTimeBucket(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const h = String(date.getUTCHours()).padStart(2, "0");
  return `${y}${m}${d}${h}`;
}

/**
 * Watcher calls every interval: find due jobs up through the current time bucket.
 *
 * Note: this scans `time_bucket <= current` (a bounded range on an indexed
 * column) rather than `time_bucket == current`. Exact-match would silently
 * miss any job left over from an earlier bucket the watcher didn't catch in
 * time (a missed tick, downtime, or a job scheduled far in the past) — the
 * partition still keeps the scan cheap since the index narrows it to a
 * handful of recent buckets, not the whole table.
 */
export function findDueJobs(currentDate) {
  const bucket = getTimeBucket(currentDate);
  const nowIso = toNaiveIso(currentDate);
  const stmt = db.prepare(
    `SELECT * FROM jobs WHERE time_bucket <= ? AND scheduled_at <= ? AND status = 'pending'`
  );
  return stmt.all(bucket, nowIso);
}

/** Watcher scans DB for due jobs and pushes them to the queue. */
function watcherTick() {
  const now = new Date();
  const dueJobs = findDueJobs(now);
  const update = db.prepare(
    `UPDATE jobs SET status = 'queued', updated_at = ? WHERE id = ?`
  );
  for (const job of dueJobs) {
    update.run(utcNowIso(), job.id);
    jobQueue.push(job.id);
  }
}

/** Worker pulls jobs from the queue and executes them. */
async function workerLoop() {
  const getJob = db.prepare(`SELECT * FROM jobs WHERE id = ?`);
  const setRunning = db.prepare(
    `UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ?`
  );
  const setResult = db.prepare(
    `UPDATE jobs SET status = ?, result = ?, updated_at = ? WHERE id = ?`
  );

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const jobId = await jobQueue.pull();
    const job = getJob.get(jobId);
    if (!job || job.status === "cancelled") continue;

    try {
      setRunning.run(utcNowIso(), jobId);

      // Simulate execution — in production this would call an LLM.
      const result = `Executed: ${job.description}`;
      setResult.run("completed", result, utcNowIso(), jobId);
    } catch (err) {
      setResult.run("failed", String(err), utcNowIso(), jobId);
    }
  }
}

/** Start watcher (interval timer) and worker (background async loop). */
export function startScheduler(intervalMs = 10_000) {
  setInterval(watcherTick, intervalMs).unref();
  workerLoop();
}
