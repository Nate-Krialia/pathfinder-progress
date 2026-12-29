/** docs/30-explore-tab-gate.md: the gate doc holds the standing format and quotes only words and actions the Hub really has (the runnable steps are written later). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { S } from "../scripts/hub/strings.js";

const doc = readFileSync("docs/30-explore-tab-gate.md", "utf8");
const app = readFileSync("scripts/hub/app.js", "utf8");
const steps = doc.split(/^## Step /m).slice(1);

test("GATE 30 doc: nineteen steps, each a short bullet list with a 'You should see:' bullet, no runnable JS yet", () => {
  assert.equal(steps.length, 19);
  for (const [i, section] of steps.entries()) {
    const bullets = section.split("\n").filter(l => /^- /.test(l));
    assert.ok(bullets.length >= 2, `step ${i + 1} has bullets`);
    assert.ok(bullets.every(b => b.length <= 700), `step ${i + 1}: every bullet is short`);
    assert.ok(bullets.some(b => /You should see:/.test(b)), `step ${i + 1} has a "You should see:" bullet`);
  }
  assert.doesNotMatch(doc, /```/, "no code blocks until the Pipeline agent writes them");
});

test("GATE 30 doc: the data-action names and the quoted words are the Hub's own", () => {
  for (const name of ["select-region", "set-explore-skill", "explore-days-down", "explore-days-up", "queue-explore", "search-area", "cancel-queued", "gather-node"]) assert.match(app, new RegExp(`"${name}"`), `${name} is an action`);
  for (const word of [S.closed, S.reasonNoSkill, S.exploreQueue(2), S.searchHeading, S.spottedHeading, S.spottedNone, S.pickRegion, S.searchNoScene, S.dangerPill.moderate, S.exploreMinDays(2), S.exploreQueued("Gate G30 Field", 2), S.exploreCancelled("Gate G30 Field"), S.reasonNoDays(2, 1), "The GM isn't connected right now, so this can't be done yet.", "Searching isn't available right now. Ask the GM.", S.gatherNotAvailable, S.gatherChecking, S.gatherQueued("<node name>"), S.gatherCancelled("<node name>"), S.gatherQueuedRow("<node name>"), S.gatherQueuedBadge]) assert.ok(doc.includes(word), `the doc quotes "${word}"`);
});
