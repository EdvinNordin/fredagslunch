import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

function pollKey(channel, timestamp) {
  return `${channel}:${timestamp}`;
}

export function createPollStore(filePath = process.env.POLL_STORE_PATH || ".data/polls.json") {
  const resolvedPath = resolve(filePath);

  function readStore() {
    try {
      const parsed = JSON.parse(readFileSync(resolvedPath, "utf8"));
      return parsed && typeof parsed === "object" && parsed.polls && typeof parsed.polls === "object"
        ? parsed
        : { polls: {} };
    } catch (error) {
      if (error.code === "ENOENT") {
        return { polls: {} };
      }
      throw error;
    }
  }

  function writeStore(data) {
    mkdirSync(dirname(resolvedPath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${resolvedPath}.${process.pid}.${randomUUID()}.tmp`;
    writeFileSync(temporaryPath, JSON.stringify(data, null, 2), { mode: 0o600 });
    renameSync(temporaryPath, resolvedPath);
  }

  return {
    save(poll) {
      if (!poll?.channel || !poll?.ts) {
        throw new Error("A poll requires a channel and message timestamp.");
      }

      const data = readStore();
      data.polls[pollKey(poll.channel, poll.ts)] = poll;
      writeStore(data);
      return poll;
    },

    get(channel, timestamp) {
      return readStore().polls[pollKey(channel, timestamp)] || null;
    },

    listOpen(channel) {
      return Object.values(readStore().polls).filter((poll) => poll.channel === channel && !poll.closed);
    },

    vote(channel, timestamp, userId, optionIndex) {
      const data = readStore();
      const poll = data.polls[pollKey(channel, timestamp)];

      if (
        !poll ||
        poll.closed ||
        !userId ||
        !Number.isInteger(optionIndex) ||
        optionIndex < 0 ||
        optionIndex >= poll.options.length
      ) {
        return null;
      }

      const choices = new Set(poll.votes?.[userId] || []);
      if (choices.has(optionIndex)) {
        choices.delete(optionIndex);
      } else {
        choices.add(optionIndex);
      }

      poll.votes ||= {};
      if (choices.size) {
        poll.votes[userId] = [...choices].sort((a, b) => a - b);
      } else {
        delete poll.votes[userId];
      }

      writeStore(data);
      return poll;
    },

    close(channel, timestamp, userId) {
      const data = readStore();
      const poll = data.polls[pollKey(channel, timestamp)];

      if (!poll || poll.createdBy !== userId) {
        return null;
      }

      if (!poll.closed) {
        poll.closed = true;
        poll.closedAt = new Date().toISOString();
        writeStore(data);
      }

      return poll;
    },

    closeBySystem(channel, timestamp) {
      const data = readStore();
      const poll = data.polls[pollKey(channel, timestamp)];

      if (!poll) {
        return null;
      }

      if (!poll.closed) {
        poll.closed = true;
        poll.closedAt = new Date().toISOString();
        writeStore(data);
      }

      return poll;
    },

    markAnnounced(channel, timestamp, resultMessageTs) {
      const data = readStore();
      const poll = data.polls[pollKey(channel, timestamp)];

      if (!poll?.closed || !resultMessageTs) {
        return null;
      }

      if (!poll.resultMessageTs) {
        poll.resultMessageTs = resultMessageTs;
        poll.announcedAt = new Date().toISOString();
        writeStore(data);
      }

      return poll;
    }
  };
}
