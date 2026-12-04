import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createPollStore } from "../src/poll-store.js";

function makeTempStore(t) {
  const directory = mkdtempSync(join(tmpdir(), "fredagslunch-polls-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const filePath = join(directory, "polls.json");
  const store = createPollStore(filePath);
  store.save({
    channel: "C123",
    ts: "123.456",
    createdBy: "Ucreator",
    options: [{ name: "Ramen" }, { name: "Sushi" }, { name: "Pizza" }],
    votes: {},
    closed: false
  });

  return { filePath, store };
}

test("votes can include multiple choices, toggle off, and persist", (t) => {
  const { filePath, store } = makeTempStore(t);

  store.vote("C123", "123.456", "Uvoter", 0);
  store.vote("C123", "123.456", "Uvoter", 2);
  assert.deepEqual(store.get("C123", "123.456").votes.Uvoter, [0, 2]);

  store.vote("C123", "123.456", "Uvoter", 0);
  assert.deepEqual(store.get("C123", "123.456").votes.Uvoter, [2]);

  const restartedStore = createPollStore(filePath);
  assert.deepEqual(restartedStore.get("C123", "123.456").votes.Uvoter, [2]);
});

test("only the creator can close a poll, and closed polls reject votes", (t) => {
  const { store } = makeTempStore(t);

  assert.equal(store.close("C123", "123.456", "Uother"), null);
  assert.equal(store.get("C123", "123.456").closed, false);

  const closedPoll = store.close("C123", "123.456", "Ucreator");
  assert.equal(closedPoll.closed, true);
  assert.equal(typeof closedPoll.closedAt, "string");
  assert.equal(store.vote("C123", "123.456", "Uvoter", 1), null);

  const announcedPoll = store.markAnnounced("C123", "123.456", "123.789");
  assert.equal(announcedPoll.resultMessageTs, "123.789");
  assert.equal(store.get("C123", "123.456").resultMessageTs, "123.789");
});

test("the scheduled close can lock every poll in its channel", (t) => {
  const { store } = makeTempStore(t);

  assert.equal(store.listOpen("C123").length, 1);
  const closedPoll = store.closeBySystem("C123", "123.456");

  assert.equal(closedPoll.closed, true);
  assert.equal(store.listOpen("C123").length, 0);
  assert.equal(store.vote("C123", "123.456", "Uvoter", 0), null);
});

test("invalid choices and missing polls do not change vote state", (t) => {
  const { store } = makeTempStore(t);

  assert.equal(store.vote("C123", "123.456", "Uvoter", 3), null);
  assert.equal(store.vote("C404", "0.0", "Uvoter", 0), null);
  assert.deepEqual(store.get("C123", "123.456").votes, {});
});
