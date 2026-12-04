import assert from "node:assert/strict";
import test from "node:test";
import { isBeforeScheduledPollClose } from "../src/schedule.js";

test("scheduled launch is allowed after 15:00 when configured to close at 15:05", () => {
  const launchedAt1504 = new Date("2026-12-04T14:04:00.000Z");
  assert.equal(isBeforeScheduledPollClose(launchedAt1504, "Europe/Stockholm", "05 15 * * 5"), true);
});

test("scheduled launch is rejected at or after the configured close time", () => {
  const launchedAt1505 = new Date("2026-12-04T14:05:00.000Z");
  const launchedAt1510 = new Date("2026-12-04T14:10:00.000Z");

  assert.equal(isBeforeScheduledPollClose(launchedAt1505, "Europe/Stockholm", "05 15 * * 5"), false);
  assert.equal(isBeforeScheduledPollClose(launchedAt1510, "Europe/Stockholm", "05 15 * * 5"), false);
});
