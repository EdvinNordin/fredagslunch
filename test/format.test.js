import assert from "node:assert/strict";
import test from "node:test";
import { buildInteractiveLunchPollMessage, buildPollResultMessage } from "../src/format.js";

const poll = {
  menuDate: "2026-12-04",
  source: "https://example.com/lunch",
  createdBy: "Ucreator",
  options: [
    { name: "Ramen Café", items: ["Miso ramen", "Shoyu ramen"] },
    { name: "Två Fiskare", items: ["Fish soup"] }
  ],
  votes: { U1: [0, 1], U2: [0] },
  closed: false
};

test("interactive poll includes multi-choice vote buttons and live counts", () => {
  const message = buildInteractiveLunchPollMessage(poll);
  const cards = message.attachments;

  assert.equal(cards.length, 2);
  assert.ok(cards.every((card) => /^#[0-9A-F]{6}$/i.test(card.color)));
  assert.equal(cards[0].blocks[0].type, "header");
  assert.equal(cards[0].blocks[0].text.text, "Ramen Café");
  assert.match(cards[0].blocks[1].text.text, /Miso ramen\nShoyu ramen/);
  assert.equal(cards[0].blocks[1].accessory.text.text, "Votes 2");
  assert.equal(cards[0].blocks[1].accessory.style, "primary");
  assert.equal(cards[1].blocks[0].type, "header");
  assert.equal(cards[1].blocks[0].text.text, "Två Fiskare");
  assert.match(cards[1].blocks[1].text.text, /Fish soup/);
  assert.equal(cards[1].blocks[1].accessory.text.text, "Votes 1");
  assert.equal(message.blocks[0].type, "header");
  assert.match(message.blocks[0].text.text, /^Lunchpoll för /);
  const closeButton = message.blocks[1].accessory;
  assert.equal(closeButton.action_id, "lunch_close");
  assert.equal(closeButton.text.text, "Stäng");
  assert.deepEqual(closeButton.visible_to_user_ids, ["Ucreator"]);
  assert.equal(closeButton.style, undefined);
  assert.ok(message.blocks.every((block) => !JSON.stringify(block).includes("example.com/lunch")));
  assert.ok(message.attachments.every((card) => !JSON.stringify(card).includes("example.com/lunch")));
});

test("interactive poll uses unique action IDs for every button", () => {
  const message = buildInteractiveLunchPollMessage(poll);
  const actionIds = [...message.blocks, ...message.attachments.flatMap((card) => card.blocks)]
    .flatMap((block) => [...(block.elements || []), block.accessory].filter(Boolean))
    .map((element) => element.action_id)
    .filter(Boolean);

  assert.equal(new Set(actionIds).size, actionIds.length);
});

test("closed poll keeps the totals but removes voting and closing controls", () => {
  const message = buildInteractiveLunchPollMessage({ ...poll, closed: true });
  const actionIds = [...message.blocks, ...message.attachments.flatMap((card) => card.blocks)]
    .flatMap((block) => [...(block.elements || []), block.accessory].filter(Boolean))
    .map((element) => element.action_id)
    .filter(Boolean);

  assert.match(message.text, /stängd/i);
  assert.deepEqual(actionIds, []);
  assert.ok(message.attachments.every((card) => !card.blocks[1].accessory));
  assert.match(message.attachments[0].blocks[0].text.text, /Ramen Café · Votes 2/);
  assert.doesNotMatch(message.attachments[0].blocks[1].text.text, /Votes 2/);
  assert.doesNotMatch(JSON.stringify(message), /example.com\/lunch/);
  assert.match(message.text, /2 röster/);
});

test("long menu details remain grouped with the restaurant while the button stays compact", () => {
  const message = buildInteractiveLunchPollMessage({
    ...poll,
    options: [{ name: "Ramen Café", items: ["A very long menu detail ".repeat(10)] }],
    votes: { U1: [0] }
  });
  const restaurantBlock = message.attachments[0].blocks[1];

  assert.equal(restaurantBlock.accessory.text.text, "Votes 1");
  assert.match(restaurantBlock.accessory.accessibility_label, /Ramen Café/);
  assert.ok(restaurantBlock.text.text.includes("A very long menu detail"));
});

test("poll result names the winner and available runner-ups", () => {
  const result = buildPollResultMessage(poll);

  assert.match(result.text, /Ramen Café/);
  assert.match(result.text, /2 röster/);
  assert.match(result.text, /Andraplats: \*Två Fiskare\* — 1 röst/);
});

test("poll result includes two runner-up places and includes tied restaurants", () => {
  const result = buildPollResultMessage({
    ...poll,
    options: [
      { name: "Winner", items: [] },
      { name: "Runner-up", items: [] },
      { name: "Tied third A", items: [] },
      { name: "Tied third B", items: [] }
    ],
    votes: {
      U1: [0, 1, 2],
      U2: [0, 1],
      U3: [0],
      U4: [3]
    }
  });

  assert.match(result.text, /Vinnare: \*Winner\* — 3 röster/);
  assert.match(result.text, /Andraplats: \*Runner-up\* — 2 röster/);
  assert.match(result.text, /Tredjeplats: \*Tied third A\*, \*Tied third B\* — 1 röst/);
});

test("poll result handles ties and polls with no votes", () => {
  const tie = buildPollResultMessage({ ...poll, votes: { U1: [0, 1] } });
  const noVotes = buildPollResultMessage({ ...poll, votes: {} });

  assert.match(tie.text, /delad förstaplats/i);
  assert.match(tie.text, /Ramen Café/);
  assert.match(tie.text, /Två Fiskare/);
  assert.match(noVotes.text, /utan röster/i);
});
