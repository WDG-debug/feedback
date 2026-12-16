import fs from 'node:fs';
import path from 'node:path';

const TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Stores { requestId -> { feedbackId, createdAt } } for 24h deduplication.
 * Persists only non-PII identifiers and timestamps.
 */
export function createIdempotencyStore(options = {}) {
  const filePath = options.filePath ?? null;
  const records = new Map();
  const inFlight = new Map();

  if (filePath) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const now = Date.now();
        for (const item of parsed) {
          if (
            item &&
            typeof item.requestId === 'string' &&
            typeof item.feedbackId === 'string' &&
            typeof item.createdAt === 'number' &&
            now - item.createdAt < TTL_MS
          ) {
            records.set(item.requestId, {
              feedbackId: item.feedbackId,
              createdAt: item.createdAt,
            });
          }
        }
      }
    } catch {
      // Fresh store if file doesn't exist yet
    }
  }

  function persist() {
    if (!filePath) return;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const arr = [...records.entries()].map(([requestId, val]) => ({
        requestId,
        feedbackId: val.feedbackId,
        createdAt: val.createdAt,
      }));
      fs.writeFileSync(filePath, JSON.stringify(arr, null, 2), 'utf8');
    } catch {
      // Non-fatal: in-memory map remains authoritative for the running process
    }
  }

  function prune(nowMs = Date.now()) {
    let changed = false;
    for (const [key, val] of records) {
      if (nowMs - val.createdAt >= TTL_MS) {
        records.delete(key);
        changed = true;
      }
    }
    if (changed) persist();
  }

  function get(requestId, nowMs = Date.now()) {
    prune(nowMs);
    return records.get(requestId) ?? null;
  }

  function record(requestId, feedbackId, nowMs = Date.now()) {
    prune(nowMs);
    const entry = { feedbackId, createdAt: nowMs };
    records.set(requestId, entry);
    persist();
    return entry;
  }

  function getInFlight(requestId) {
    return inFlight.get(requestId) ?? null;
  }

  function setInFlight(requestId, promise) {
    inFlight.set(requestId, promise);
    const cleanup = () => {
      if (inFlight.get(requestId) === promise) {
        inFlight.delete(requestId);
      }
    };
    promise.then(cleanup, cleanup);
  }

  return { get, record, getInFlight, setInFlight };
}
