/**
 * Explore slice 2 in the Hub's model and drawing: the Gather buttons of "Things you've spotted", the one neutral line, the queued rows, and what a refusal is allowed to say. Pure.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { exploreFacts, exploreState } from "./hub-fixtures.js";
import { exploreTab, gatherFailure, gatherRequest } from "../scripts/hub/viewmodels-explore.js";
import { hubModel } from "../scripts/hub/viewmodels.js";
import { renderHubMain } from "../scripts/hub/render.js";
import { S } from "../scripts/hub/strings.js";

const NODE = { id: "tok-1", name: "Herb Patch", sceneId: "scene-1" };
const OTHER = { id: "tok-2", name: "Ore <b>Vein</b>", sceneId: "scene-1" };
const SKILLS = [{ skill: "nature", label: "Nature", modifier: 7 }, { skill: "survival", label: "Survival", modifier: -1 }];
const facts = (nodes, extra = {}) => exploreFacts({ explore: { regions: [], queued: [], queuedGathers: [], spotted: [NODE, OTHER], nodes, scene: { open: true, hasToken: true }, ...extra } });
const items = f => exploreTab(f, exploreState()).list.spotted.items;
const READY = { state: "ready", byId: { "tok-1": { available: true, skills: SKILLS }, "tok-2": { available: false, skills: SKILLS } } };

test("GATHER ROWS: before the GM client is asked a spotted node is just a name; while it is asked it says so", () => {
  assert.deepEqual(items(facts({ state: "none", byId: {} })).map(i => i.gather.kind), ["none", "none"]);
  const loading = items(facts({ state: "loading", byId: {} }));
  assert.deepEqual(loading.map(i => [i.gather.kind, i.gather.note]), [["loading", S.gatherChecking], ["loading", S.gatherChecking]]);
});

test("GATHER ROWS: an available node offers one button per skill with the character's own modifier; every other case is the one neutral line", () => {
  const [a, b] = items(facts(READY));
  assert.equal(a.gather.kind, "ready");
  assert.deepEqual(a.gather.skills.map(k => [k.skill, k.label]), [["nature", "Nature"], ["survival", "Survival"]]);
  assert.match(a.gather.skills[0].modifierText, /\+7$/);
  assert.match(a.gather.skills[1].modifierText, /[-\u2212]1$/, "a negative modifier keeps its sign");
  assert.equal(b.gather.kind, "unavailable");
  assert.equal(b.gather.note, "Not available right now");
  // the GM client did not list the node, or could not be reached: the same line
  for (const nodes of [{ state: "ready", byId: {} }, { state: "error", byId: {} }]) assert.ok(items(facts(nodes)).every(i => i.gather.kind === "unavailable" && i.gather.note === "Not available right now"));
  // an available node with no skill to roll is not offered either
  assert.equal(items(facts({ state: "ready", byId: { "tok-1": { available: true, skills: [] } } }))[0].gather.kind, "unavailable");
});

test("GATHER ROWS: a queued gather shows Queued on its node (no buttons) and a row with Cancel", () => {
  const f = facts(READY, { queuedGathers: [{ actionId: "a1", tokenId: "tok-1", nodeName: "Herb Patch" }] });
  const tab = exploreTab(f, exploreState());
  assert.deepEqual([tab.list.spotted.items[0].gather.kind, tab.list.spotted.items[0].gather.note], ["queued", "Queued"]);
  assert.deepEqual(tab.queued.map(q => [q.actionId, q.text, q.cancel]), [["a1", "Gather at Herb Patch", S.cancelQueued]]);
  assert.equal(gatherRequest(f, exploreState(), "tok-1", "nature"), null, "a second gather on a queued node is not offered");
});

test("GATHER REQUEST: only an offered node and skill makes a request, with the ids the screen needs", () => {
  const f = facts(READY);
  assert.deepEqual(gatherRequest(f, exploreState(), "tok-1", "nature"), { sceneId: "scene-1", tokenId: "tok-1", skill: "nature", name: "Herb Patch" });
  for (const [id, skill] of [["tok-1", "arcana"], ["tok-2", "nature"], ["tok-9", "nature"], ["tok-1", undefined]]) assert.equal(gatherRequest(f, exploreState(), id, skill), null, `${id}/${skill}`);
});

test("GATHER FAILURE: the GM not being there, and the module's own 'something went wrong', are said; every other refusal is the one neutral line", () => {
  assert.equal(gatherFailure("The GM isn't connected right now, so this can't be done yet."), "The GM isn't connected right now, so this can't be done yet.");
  assert.equal(gatherFailure("Error: Something went wrong; tell the GM."), "Something went wrong; tell the GM.");
  for (const leaky of ["Herb Patch is depleted", "Herb Patch has no free charge left: every charge it has is already claimed by a queued gather", "That node isn't there (any more).",
    "Herb Patch has not been found yet", "Ann needs a token on the scene to gather there.", 'skill "arcana" is not allowed for Herb nodes (allowed: nature)', "Not available right now", "", undefined, "gather: Bob does not own Ann"]) {
    assert.equal(gatherFailure(leaky), "Not available right now", String(leaky));
  }
});

test("GATHER DRAWING: a button per skill with the node and skill on it, names escaped, the neutral line in words, nothing else about the node", () => {
  const html = renderHubMain(hubModel(facts(READY), exploreState()));
  assert.match(html, /data-action="gather-node"[^>]*data-node="tok-1"[^>]*data-skill="nature"/);
  assert.match(html, /data-skill="survival"/);
  assert.equal((html.match(/data-action="gather-node"/g) ?? []).length, 2, "two skills on the one available node; none on the unavailable one");
  assert.match(html, /Ore &lt;b&gt;Vein&lt;\/b&gt;/, "the name is escaped");
  assert.doesNotMatch(html, /Ore <b>/);
  assert.match(html, /Not available right now/);
  const queued = renderHubMain(hubModel(facts(READY, { queuedGathers: [{ actionId: "a1", tokenId: "tok-1", nodeName: "Herb Patch" }] }), exploreState()));
  assert.match(queued, /Gather at Herb Patch[\s\S]*data-action="cancel-queued"[^>]*data-action-id="a1"/);
});

test("GATHER LEAK SCAN: a tier, a DC, a charge count and a claim count planted on the view, the node, the queued row and the spotted entry (a node that is shown) reach neither the model nor the HTML", () => {
  const CAN = 7731;
  const planted = {
    state: "ready",
    byId: { "tok-1": { available: true, skills: SKILLS.map(k => ({ ...k, dc: CAN, tier: CAN })), tier: CAN, charges: CAN, reservedCharges: CAN, perceptionDC: CAN, explorationDC: CAN, spawnTable: [CAN], encounterChance: CAN, ladder: { dc: CAN } } },
    tier: CAN, charges: CAN
  };
  const f = facts(planted, {
    spotted: [{ ...NODE, tier: CAN, charges: CAN, perceptionDC: CAN, nodeType: "herb-secret" }, OTHER],
    queuedGathers: [{ actionId: "a9", tokenId: "tok-2", nodeName: "Ore", detail: "1 charge claimed, no days", charges: CAN, tier: CAN }]
  });
  const model = hubModel(f, exploreState());
  const text = (JSON.stringify(model.body) + renderHubMain(model)).replaceAll("pfp-option-tier", "pfp-option-style");      // (that class name is the stylesheet's, not data)
  assert.match(text, /data-action="gather-node"/, "the planted node is drawn, not skipped");
  for (const word of [String(CAN), "tier", "charges", "reservedCharges", "perceptionDC", "explorationDC", "spawnTable", "encounterChance", "ladder", "herb-secret", "1 charge claimed"]) assert.ok(!text.includes(word), `${word} reached the model or the HTML`);
  assert.ok(JSON.stringify({ x: { tier: CAN } }).includes(String(CAN)), "the scan can see a planted value");
});
