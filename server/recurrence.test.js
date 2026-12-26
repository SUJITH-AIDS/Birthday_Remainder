import test from "node:test";
import assert from "node:assert/strict";
import { localTimeAsUtc, occurrenceKeys } from "./recurrence.js";

const event = (event_date, recurrence_type, recurrence_interval = 1) => ({
  event_date, recurrence_type, recurrence_interval,
});

test("yearly leap-day dates fall back to February 28 in common years", () => {
  assert.deepEqual(
    occurrenceKeys(event("2000-02-29", "yearly"), 800, new Date(2027, 0, 1, 12)),
    ["2027-02-28", "2028-02-29", "2029-02-28"],
  );
});

test("monthly recurrences clamp to the final day of shorter months", () => {
  assert.deepEqual(
    occurrenceKeys(event("2025-01-31", "monthly"), 90, new Date(2025, 1, 1, 12)),
    ["2025-02-28", "2025-03-31", "2025-04-30"],
  );
});

test("weekly recurrences honor the original weekday and interval", () => {
  assert.deepEqual(
    occurrenceKeys(event("2025-01-03", "weekly", 1), 14, new Date(2025, 0, 5, 12)),
    ["2025-01-10", "2025-01-17"],
  );
});

test("custom month intervals and one-time dates use their configured occurrence", () => {
  assert.deepEqual(
    occurrenceKeys(event("2025-01-31", "custom", 2), 90, new Date(2025, 1, 2, 12)),
    ["2025-03-31"],
  );
  assert.deepEqual(
    occurrenceKeys(event("2025-01-31", "once"), 90, new Date(2025, 1, 2, 12)),
    [],
  );
});

test("reminder wall-clock times are converted in the account timezone", () => {
  assert.equal(localTimeAsUtc("2026-01-15", "08:00", "America/New_York").toISOString(), "2026-01-15T13:00:00.000Z");
});
