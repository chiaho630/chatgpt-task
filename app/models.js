/**
 * Job row shape (SQLite `jobs` table):
 *   id, time_bucket, description, scheduled_at, status, result, created_at, updated_at
 *
 * All datetimes are stored as naive UTC ISO strings ("YYYY-MM-DDTHH:MM:SS") so
 * plain string comparison (`<=`) sorts chronologically, matching the Python
 * reference's naive `datetime` columns.
 */

export function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "");
}

/** Parse a user-supplied ISO string, treating a missing offset as UTC. */
export function parseIso(value) {
  const hasOffset = /Z$|[+-]\d{2}:\d{2}$/.test(value);
  const date = new Date(hasOffset ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid ISO 8601 datetime: ${value}`);
  }
  return date;
}

export function toNaiveIso(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, "");
}

export function rowToJob(row) {
  if (!row) return null;
  return {
    job_id: row.id,
    time_bucket: row.time_bucket,
    description: row.description,
    scheduled_at: row.scheduled_at,
    status: row.status,
    result: row.result,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
