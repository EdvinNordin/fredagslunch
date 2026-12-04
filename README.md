# Fredagslunch Slack Bot

A Slack bot that scrapes https://umealunchguide.se/ and returns lunch options for the current day.

## Features

- Slash command: `/frelunch` (posts an interactive poll with live vote counts)
- Optional mention trigger: mention the bot and include the word `lunch`
- Scrapes restaurant names and menu items from Umea Lunch Guide
- Friday-only mode by default (`FRIDAY_ONLY=true`)

## 1. Create a Slack App

1. Go to https://api.slack.com/apps and click **Create New App**.
2. Enable **Socket Mode** and generate an **App-Level Token** with scope `connections:write`.
3. Under **Interactivity & Shortcuts**, enable interactivity. With Socket Mode, no request URL is needed.
4. Under **OAuth & Permissions**, add these bot token scopes:
    - `commands`
    - `chat:write`
    - `app_mentions:read`
5. Install the app to your workspace and copy the **Bot User OAuth Token** (`xoxb-...`).
6. Under **Basic Information**, copy the **Signing Secret**.
7. Under **Slash Commands**, create `/frelunch`.

## 2. Configure environment

Copy `.env.example` to `.env` and fill in your values.

## 3. Install and run

```bash
npm install
npm start
```

## 4. Test the scraper without Slack

```bash
npm run scrape
```

## Notes

- The bot is Friday-only by default and returns Friday menus from the site's embedded data.
- You can set `FRIDAY_ONLY=false` in `.env` to return whatever date is current in the feed.
- Each person can vote for multiple restaurants. Clicking a selected restaurant again removes that vote; the counts update in the poll message.
- Each option shows the restaurant name and menu with its vote-count button beside it.
- Each option uses a Slack attachment for a colored stripe; its content and controls remain Block Kit blocks.
- Vote buttons use Slack's built-in green primary style; Block Kit doesn't support custom button colors.
- Polls stay open until the person who created the poll closes it. Slack only displays the close button to the creator.
- Closing a poll posts a separate result message with the winner and up to two runner-up places; ties and no-vote polls are handled.
- Votes are stored in `.data/polls.json` by default. Set `POLL_STORE_PATH` to change the location. The file persists across restarts, so use persistent disk and a single bot instance; multiple instances need shared storage.
- Optional weekly posting uses a macOS LaunchAgent: run `scripts/install-macos-schedule.sh` once to start the socket with `--scheduled-run` at the configured Friday time (currently 15:31). That flag posts one poll immediately after the socket connects; ordinary `npm start` runs do not auto-post. `SCHEDULED_POLL_STOP_CRON` defaults to 15:35 and closes every open poll in the configured channel, posting results; then the socket shuts down immediately. Set `SCHEDULED_POLL_CHANNEL_ID`, `SCHEDULED_POLL_OWNER_ID`, and `SCHEDULED_POLL_TIMEZONE` (default `Europe/Stockholm`). The Mac must be logged in, awake, and connected to the internet.
