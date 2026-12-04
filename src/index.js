import dotenv from "dotenv";
import { App } from "@slack/bolt";
import cron from "node-cron";
import { getTodayLunchOptions } from "./scraper.js";
import {
  buildInteractiveLunchPollMessage,
  buildLunchSlackMessage,
  buildPollResultMessage
} from "./format.js";
import { createPollStore } from "./poll-store.js";

dotenv.config();

const requiredEnv = ["SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET", "SLACK_APP_TOKEN"];
for (const key of requiredEnv) {
  if (!process.env[key]) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
}

const useSocketMode = (process.env.SLACK_SOCKET_MODE || "true").toLowerCase() === "true";
const fridayOnly = (process.env.FRIDAY_ONLY || "true").toLowerCase() === "true";

const app = new App({
  token: process.env.SLACK_BOT_TOKEN,
  signingSecret: process.env.SLACK_SIGNING_SECRET,
  socketMode: useSocketMode,
  appToken: process.env.SLACK_APP_TOKEN
});
const pollStore = createPollStore();
const pendingPollUpdates = new Map();
const pendingPollAnnouncements = new Set();
let scheduledPollStopTask;

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function fetchAndFormatLunch() {
  const data = await getTodayLunchOptions({ fridayOnly });

  return buildLunchSlackMessage(data);
}

async function fetchLunchData() {
  return getTodayLunchOptions({ fridayOnly });
}

function toSafeSlashText(message) {
  const text = (message?.text || "Kunde inte hamta lunch just nu.").trim();
  // Keep slash command payload comfortably below Slack text limits.
  return text.length > 2800 ? `${text.slice(0, 2799)}…` : text;
}

function isChannelNotFoundError(error) {
  return error?.code === "slack_webapi_platform_error" && error?.data?.error === "channel_not_found";
}

async function updatePollMessage(client, channel, timestamp) {
  const key = `${channel}:${timestamp}`;
  const previous = pendingPollUpdates.get(key) || Promise.resolve();
  const update = previous.catch(() => {}).then(async () => {
    const poll = pollStore.get(channel, timestamp);
    if (!poll) {
      return;
    }

    const message = buildInteractiveLunchPollMessage(poll);
    await client.chat.update({
      channel,
      ts: timestamp,
      text: message.text,
      blocks: message.blocks,
      attachments: message.attachments
    });
  });

  pendingPollUpdates.set(key, update);
  try {
    await update;
  } finally {
    if (pendingPollUpdates.get(key) === update) {
      pendingPollUpdates.delete(key);
    }
  }
}

async function announcePollResult(client, poll) {
  const key = `${poll.channel}:${poll.ts}`;
  if (poll.resultMessageTs || pendingPollAnnouncements.has(key)) {
    return;
  }

  pendingPollAnnouncements.add(key);
  try {
    const result = buildPollResultMessage(poll);
    const announcement = await client.chat.postMessage({
      channel: poll.channel,
      text: result.text,
      blocks: result.blocks,
      unfurl_links: false,
      unfurl_media: false
    });
    pollStore.markAnnounced(poll.channel, poll.ts, announcement.ts);
  } finally {
    pendingPollAnnouncements.delete(key);
  }
}

async function postLunchPoll({ client, channel, createdBy, scheduled = false }) {
  const data = await fetchLunchData();
  if (!data.options.length) {
    return { status: "no-options", menuDate: data.menuDate };
  }

  // Keep within Slack's 20-attachment guidance and 50-block message limit.
  if (data.options.length > 20 || data.options.length + 3 > 50) {
    return { status: "too-many-options" };
  }

  const poll = {
    channel,
    createdBy,
    menuDate: data.menuDate,
    source: data.source,
    options: data.options.map(({ name, items }) => ({ name, items })),
    votes: {},
    closed: false,
    scheduled,
    createdAt: new Date().toISOString()
  };
  const message = buildInteractiveLunchPollMessage(poll);

  let post;
  try {
    post = await client.chat.postMessage({
      channel,
      text: message.text,
      blocks: message.blocks,
      attachments: message.attachments,
      unfurl_links: false,
      unfurl_media: false
    });
  } catch (error) {
    error.pollMessage = message;
    throw error;
  }

  poll.ts = post.ts;
  try {
    pollStore.save(poll);
  } catch (storageError) {
    const storageErrorText = "Omröstningen kunde inte aktiveras eftersom röstlagringen inte fungerar.";
    try {
      await client.chat.update({
        channel,
        ts: post.ts,
        text: storageErrorText,
        blocks: [{ type: "section", text: { type: "mrkdwn", text: storageErrorText } }],
        attachments: []
      });
    } catch (updateError) {
      console.error("Could not disable poll after storage failure:", updateError);
    }
    throw storageError;
  }

  return { status: "posted", poll };
}

function isWithinScheduledPollWindow(timezone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const minuteOfDay = Number(values.hour) * 60 + Number(values.minute);

  return values.weekday === "Fri" && minuteOfDay >= 14 * 60 + 55 && minuteOfDay < 15 * 60;
}

async function configureScheduledPoll() {
  if (!process.argv.includes("--scheduled-run")) {
    return;
  }

  const channel = process.env.SCHEDULED_POLL_CHANNEL_ID?.trim();
  const ownerId = process.env.SCHEDULED_POLL_OWNER_ID?.trim();

  if (!channel || !ownerId) {
    console.error("Scheduled runs need both SCHEDULED_POLL_CHANNEL_ID and SCHEDULED_POLL_OWNER_ID.");
    await app.stop();
    return;
  }

  const timezone = process.env.SCHEDULED_POLL_TIMEZONE || "Europe/Stockholm";
  if (!isWithinScheduledPollWindow(timezone)) {
    console.warn(`Scheduled run started outside its Friday 14:55-15:00 window (${timezone}); stopping without posting.`);
    await app.stop();
    return;
  }

  const stopExpression = process.env.SCHEDULED_POLL_STOP_CRON || "0 15 * * 5";
  if (!cron.validate(stopExpression)) {
    console.error(`Invalid SCHEDULED_POLL_STOP_CRON expression: ${stopExpression}`);
    await app.stop();
    return;
  }

  try {
    scheduledPollStopTask = cron.schedule(stopExpression, async () => {
      console.log(`Closing open polls in ${channel} at ${stopExpression} (${timezone}).`);
      try {
        const pollsToClose = pollStore.listOpen(channel);
        for (let index = 0; index < pollsToClose.length; index += 1) {
          const poll = pollsToClose[index];
          const closedPoll = pollStore.closeBySystem(channel, poll.ts);
          if (!closedPoll) {
            continue;
          }

          try {
            await updatePollMessage(app.client, channel, poll.ts);
          } catch (updateError) {
            console.error(`Scheduled poll ${poll.ts} close update failed:`, updateError);
          }

          try {
            await announcePollResult(app.client, closedPoll);
          } catch (announcementError) {
            console.error(`Scheduled poll ${poll.ts} result announcement failed:`, announcementError);
          }

          if (index < pollsToClose.length - 1) {
            await delay(1100);
          }
        }
      } catch (error) {
        console.error("Scheduled poll close failed:", error);
      } finally {
        scheduledPollStopTask?.stop();
        await app.stop();
        console.log("Scheduled results posted; Slack socket stopped.");
      }
    }, { timezone });

    const result = await postLunchPoll({
      client: app.client,
      channel,
      createdBy: ownerId,
      scheduled: true
    });

    if (result.status !== "posted") {
      console.warn(`Scheduled lunch poll skipped: ${result.status}.`);
    } else {
      console.log(`Scheduled lunch poll posted to ${channel}; it will close at ${stopExpression} (${timezone}).`);
    }
  } catch (error) {
    console.error(`Could not start scheduled lunch poll for ${channel}:`, error);
  }
}

app.command("/frelunch", async ({ ack, respond, command, client }) => {
  await ack();

  try {
    const result = await postLunchPoll({
      client,
      channel: command.channel_id,
      createdBy: command.user_id
    });

    if (result.status === "no-options") {
      await respond({
        response_type: "ephemeral",
        text: toSafeSlashText({ text: `Hittade inga lunchalternativ för ${result.menuDate || "idag"}.` })
      });
      return;
    }

    if (result.status === "too-many-options") {
      await respond({
        response_type: "ephemeral",
        text: "För många restauranger för en enda omröstning i Slack."
      });
      return;
    }
  } catch (error) {
    if (isChannelNotFoundError(error) && error.pollMessage) {
      await respond({
        response_type: "in_channel",
        text:
          `${toSafeSlashText({ text: error.pollMessage.text })}\n\n` +
          "Bjud in appen till kanalen och försök igen för att skapa en interaktiv omröstning."
      });
      return;
    }

    console.error("/frelunch failed:", error);

    try {
      await respond({
        response_type: "ephemeral",
        text: "Kunde inte skapa omröstningen just nu. Försök igen om en stund."
      });
    } catch (respondError) {
      console.error("/frelunch fallback respond failed:", {
        message: respondError?.message,
        status: respondError?.response?.status,
        data: respondError?.response?.data
      });
    }
  }
});

app.action(/^lunch_vote_\d+$/, async ({ ack, body, action, client }) => {
  await ack();

  const channel = body.channel?.id;
  const timestamp = body.message?.ts;
  const optionIndex = Number(action.value);
  if (!channel || !timestamp || !body.user?.id || !Number.isInteger(optionIndex)) {
    return;
  }

  try {
    const poll = pollStore.vote(channel, timestamp, body.user.id, optionIndex);
    if (poll) {
      await updatePollMessage(client, channel, timestamp);
    }
  } catch (error) {
    console.error("Lunch poll vote failed:", error);
  }
});

app.action("lunch_close", async ({ ack, body, client, respond }) => {
  await ack();

  const channel = body.channel?.id;
  const timestamp = body.message?.ts;
  const userId = body.user?.id;
  if (!channel || !timestamp || !userId) {
    return;
  }

  try {
    const poll = pollStore.get(channel, timestamp);
    if (!poll) {
      return;
    }

    if (poll.createdBy !== userId) {
      await respond({
        response_type: "ephemeral",
        text: "Endast personen som skapade omröstningen kan stänga den."
      });
      return;
    }

    const closedPoll = pollStore.close(channel, timestamp, userId);
    if (!closedPoll) {
      return;
    }

    try {
      await updatePollMessage(client, channel, timestamp);
    } catch (updateError) {
      console.error("Closed poll message update failed:", updateError);
    }

    await announcePollResult(client, closedPoll);
  } catch (error) {
    console.error("Lunch poll close failed:", error);
  }
});

app.event("app_mention", async ({ event, say }) => {
  const text = event.text?.toLowerCase() || "";
  if (!text.includes("lunch")) {
    return;
  }

  try {
    const message = await fetchAndFormatLunch();
    await say({ text: message.text, blocks: message.blocks });
  } catch (error) {
    console.error("app_mention failed:", error);
    await say("Kunde inte hamta lunch just nu.");
  }
});

(async () => {
  const port = Number.parseInt(process.env.PORT || "3000", 10);

  if (useSocketMode) {
    await app.start();
    console.log("Slack lunch bot is running in Socket Mode.");
  } else {
    await app.start(port);
    console.log(`Slack lunch bot is running on port ${port}.`);
  }

  await configureScheduledPoll();
})();
