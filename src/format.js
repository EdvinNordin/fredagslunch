function truncateText(text, maxLen) {
  if (text.length <= maxLen) {
    return text;
  }

  return `${text.slice(0, maxLen - 1)}…`;
}

function formatDate(dateString) {
  if (!dateString) {
    return "okänd dag";
  }

  return new Date(`${dateString}T12:00:00`).toLocaleDateString("sv-SE", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  });
}

const POLL_CARD_COLORS = ["#36C5F0", "#2EB67D", "#ECB22E", "#E01E5A", "#4A154B"];

function getPollVoteCounts(poll) {
  const counts = poll.options.map(() => 0);

  for (const choices of Object.values(poll.votes || {})) {
    for (const optionIndex of choices) {
      if (Number.isInteger(optionIndex) && optionIndex >= 0 && optionIndex < counts.length) {
        counts[optionIndex] += 1;
      }
    }
  }

  return counts;
}

function formatRestaurantNames(options) {
  return options.map((option) => `*${option.name}*`).join(", ");
}

export function buildPollResultMessage(poll) {
  const menuDateText = formatDate(poll.menuDate);
  const voteCounts = getPollVoteCounts(poll);
  const highestCount = Math.max(0, ...voteCounts);
  const lines = [`*Resultat: lunchpoll för ${menuDateText}*`];

  if (highestCount === 0) {
    lines.push("Omröstningen stängdes utan röster.");
  } else {
    const rankedOptions = poll.options
      .map((option, index) => ({ ...option, votes: voteCounts[index] }))
      .sort((left, right) => right.votes - left.votes);
    const winnerGroup = rankedOptions.filter((option) => option.votes === highestCount);
    const winnerCountText = highestCount === 1 ? "1 röst" : `${highestCount} röster`;

    if (winnerGroup.length === 1) {
      lines.push(`🏆 Vinnare: ${formatRestaurantNames(winnerGroup)} — ${winnerCountText}.`);
    } else {
      lines.push(`🤝 Delad förstaplats: ${formatRestaurantNames(winnerGroup)} — ${winnerCountText} vardera.`);
    }

    const runnerUpGroups = [];
    for (const option of rankedOptions.filter((candidate) => candidate.votes < highestCount)) {
      let group = runnerUpGroups.at(-1);
      if (!group || group[0].votes !== option.votes) {
        group = [];
        runnerUpGroups.push(group);
      }
      group.push(option);
    }

    const runnerUpPlaces = ["🥈 Andraplats", "🥉 Tredjeplats"];
    for (let index = 0; index < Math.min(runnerUpGroups.length, runnerUpPlaces.length); index += 1) {
      const group = runnerUpGroups[index];
      const count = group[0].votes;
      const countText = count === 1 ? "1 röst" : `${count} röster`;
      lines.push(`${runnerUpPlaces[index]}: ${formatRestaurantNames(group)} — ${countText}.`);
    }
  }

  const text = lines.join("\n");
  return {
    text,
    blocks: [{ type: "section", text: { type: "mrkdwn", text } }]
  };
}

export function buildLunchSlackMessage(data) {
  const menuDateText = formatDate(data.menuDate);

  if (!data.options.length) {
    return {
      response_type: "ephemeral",
      text: `Hittade inga lunchalternativ för ${menuDateText}. Kolla ${data.source}`
    };
  }

  const lines = [];
  for (const restaurant of data.options) {
    lines.push(`*${restaurant.name}*`);

    for (const item of restaurant.items) {
      lines.push(`• ${truncateText(item, 140)}`);
    }

    lines.push("");
  }

  const body = lines.join("\n").trim();
  const fridayNote = data.fridayOnly ? "(endast fredag)" : "";
  const text = truncateText(
    `Lunchförslag för ${menuDateText} ${fridayNote}\n\n${body}\n\nKälla: ${data.source}`,
    3500
  );

  return {
    response_type: "in_channel",
    text,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text
        }
      }
    ]
  };
}

export function buildInteractiveLunchPollMessage(poll) {
  const menuDateText = formatDate(poll.menuDate);
  const voteCounts = getPollVoteCounts(poll);

  const lines = [
    `*Lunchpoll för ${menuDateText}*`,
    poll.closed
      ? "Omröstningen är stängd. Slutresultatet visas nedan."
      : "Klicka på röstsiffran bredvid ett eller flera alternativ för att rösta. Klicka igen för att ta bort din röst."
  ];

  for (const [index, option] of poll.options.entries()) {
    const items = (option.items || []).join("\n") || "Meny saknas.";
    const count = voteCounts[index];
    const countText = count === 1 ? "1 röst" : `${count} röster`;
    lines.push(`*${option.name}* — ${items} · ${countText}`);
  }

  const text = truncateText(lines.join("\n"), 3500);
  const blocks = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: `Lunchpoll för ${menuDateText}`
      }
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: lines[1]
      },
      ...(poll.closed
        ? {}
        : {
            accessory: {
              type: "button",
              action_id: "lunch_close",
              value: "close",
              text: { type: "plain_text", text: "Stäng" },
              ...(poll.createdBy ? { visible_to_user_ids: [poll.createdBy] } : {})
            }
          })
    }
  ];

  const attachments = [];

  for (const [index, option] of poll.options.entries()) {
    const items = truncateText((option.items || []).join("\n") || "Meny saknas.", 2800);
    const count = voteCounts[index];
    const countText = count === 1 ? "1 röst" : `${count} röster`;

    attachments.push({
      color: POLL_CARD_COLORS[index % POLL_CARD_COLORS.length],
      blocks: [
        {
          type: "header",
          text: {
            type: "plain_text",
            text: poll.closed ? `${option.name} · Votes ${count}` : option.name
          }
        },
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: items
          },
          ...(poll.closed
            ? {}
            : {
                accessory: {
                  type: "button",
                  action_id: `lunch_vote_${index}`,
                  value: String(index),
                  text: {
                    type: "plain_text",
                    text: `Votes ${count}`
                  },
                  style: "primary",
                  accessibility_label: truncateText(
                    `${countText}. Rösta på ${option.name}. Tryck igen för att ta bort din röst.`,
                    75
                  )
                }
              })
        }
      ]
    });
  }

  return { text, blocks, attachments };
}
