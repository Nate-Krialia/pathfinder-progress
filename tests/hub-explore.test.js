/**
 * The Hub's Explore tab, slice 1 (docs/30-explore-tab-gate.md): the view-model and the drawing, as plain data. No Foundry. Region cards, the skill and the days of an expedition,
 * what is queued, the search, "Things you've spotted"; every state in plain words; nothing that carries a DC, odds, a tier, a charge count or how many nodes there are.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { exploreTab, exploreRequest, selectRegion, stepExploreDays, exploreDays, selectedRegionId, setExploreSkill } from "../scripts/hub/viewmodels-explore.js";
import { hubModel, tabRow, emptyState } from "../scripts/hub/viewmodels.js";
import { renderHubMain } from "../scripts/hub/render.js";
import { FIELD, MARSH, exploreFacts, exploreState } from "./hub-fixtures.js";
import { DIFFICULTY_WORDS } from "../scripts/difficulty.js";
import { S } from "../scripts/hub/strings.js";

const tab = (over, state) => exploreTab(exploreFacts(over), exploreState(state));
const html = (over, state) => renderHubMain(hubModel(exploreFacts(over), exploreState(state)));

test("the region list: a card per region with its name, a danger pill and 'at least N days'; nothing is chosen until the player picks (two regions)", () => {
  const t = tab();
  assert.deepEqual(t.list.cards.map(c => [c.name, c.pill, c.minDays, c.selected]), [["Gate Field", "Moderate danger", "At least 2 days", false], ["Gate Marsh of the Long and Winding Name", "High danger", "At least 1 day", false]]);
  assert.deepEqual(t.detail, { kind: "empty", text: "Pick a place on the left." });
  assert.equal(t.list.empty, null);
  assert.equal(selectedRegionId(exploreFacts(), exploreState()), null);
  assert.equal(tab({ explore: { regions: [FIELD] } }).detail.kind, "region", "the only region is shown without a click");
});

test("a region with no danger label has no pill; an unknown label is not invented", () => {
  assert.deepEqual(tab({ explore: { regions: [{ ...FIELD, danger: null }, { ...MARSH, danger: "deadly" }] } }).list.cards.map(c => c.pill), [null, null]);
});

test("empty and loading, in plain words", () => {
  const none = tab({ explore: { regions: [] } });
  assert.deepEqual([none.list.empty, none.list.emptyLine, none.detail.text], ["There's nowhere to explore from here yet.", "Ask the GM which place your party can reach.", "There's nowhere to explore from here yet."]);
  const loading = tab({ explore: { regions: [] }, definitions: "loading" });
  assert.deepEqual([loading.list.empty, loading.list.emptyLine, loading.detail.text], ["Loading the places you can explore…", null, "Loading the places you can explore…"]);
});

test("the region view: skills with the player's own modifier, days from the region's minimum, and the Queue button", () => {
  const t = tab({}, { regionId: "gate-field" });
  assert.deepEqual([t.detail.name, t.detail.pill, t.detail.minDays], ["Gate Field", "Moderate danger", "At least 2 days"]);
  assert.deepEqual(t.detail.skills.options.map(o => [o.skill, o.label, o.modifierText, o.selected]), [["survival", "Survival", "Your modifier +7", false], ["nature", "Nature", "Your modifier +5", false]]);
  assert.deepEqual([t.detail.days.value, t.detail.days.text, t.detail.days.down.disabled, t.detail.days.up.disabled], [2, "2 days", true, false]);
  assert.deepEqual([t.detail.queue.text, t.detail.queue.disabled, t.detail.queue.reason], ["Queue 2 days of exploring", true, "Choose a skill to roll with first."]);
  const picked = tab({}, { regionId: "gate-field", exploreSkill: "nature" });
  assert.deepEqual([picked.detail.queue.disabled, picked.detail.queue.reason, picked.detail.skills.options.map(o => o.selected)], [false, null, [false, true]]);
  const single = tab({}, { regionId: "gate-marsh" });
  assert.deepEqual([single.detail.skills.options.map(o => o.selected), single.detail.queue.disabled, single.detail.queue.text], [[true], false, "Queue 1 day of exploring"], "a single skill is chosen for the player");
});

test("days: never below the region's days, never above 10 or the free days; when fewer are free than the minimum the minimum stays and Queue says why", () => {
  const region = FIELD;
  let state = selectRegion(exploreState(), "gate-field");
  assert.equal(exploreDays(region, state, 20), 2);
  state = stepExploreDays(state, -1, region, 20);
  assert.equal(state.exploreDays, 2, "not below the region's days");
  for (let i = 0; i < 15; i++) state = stepExploreDays(state, 1, region, 20);
  assert.equal(state.exploreDays, 10, "not above 10");
  state = stepExploreDays(selectRegion(exploreState(), "gate-field"), 1, region, 4);
  state = stepExploreDays(stepExploreDays(state, 1, region, 4), 1, region, 4);
  assert.equal(state.exploreDays, 4, "not above the free days");
  const few = tab({ days: { free: 1, reserved: 0 } }, { regionId: "gate-field", exploreSkill: "nature" });
  assert.deepEqual([few.detail.days.value, few.detail.queue.disabled, few.detail.queue.reason, few.detail.days.up.disabled], [2, true, "This takes 2 days and you have 1 free.", true]);
  const marsh = tab({ days: { free: 0, reserved: 3 } }, { regionId: "gate-marsh" });
  assert.equal(marsh.detail.queue.reason, "This takes 1 day and you have 0 free.");
  assert.equal(selectRegion(state, "gate-marsh").exploreDays, null, "another region starts at its own minimum");
  assert.equal(selectRegion(setExploreSkill(state, "nature"), "gate-marsh").exploreSkill, null, "and with no skill");
});

test("closed downtime: the Queue button says so, and Search stays available (it needs no downtime)", () => {
  const closed = tab({ downtime: { open: false, participant: false } }, { regionId: "gate-field", exploreSkill: "nature" });
  assert.deepEqual([closed.detail.queue.disabled, closed.detail.queue.reason], [true, "Downtime isn't open right now"]);
  assert.equal(closed.search.button.disabled, false);
  const away = tab({ downtime: { open: true, participant: false } }, { regionId: "gate-field", exploreSkill: "nature" });
  assert.equal(away.detail.queue.reason, "Downtime is open, but you weren't here for it");
});

test("queued expeditions: a row with Cancel for each, a Queued badge on the region's card, in the character's own words", () => {
  const t = tab({ explore: { queued: [{ actionId: "a1", regionId: "gate-field", regionName: "Gate Field", days: 3, skill: "nature" }, { actionId: "a2", regionId: "gate-marsh", regionName: "Gate Marsh", days: 1, skill: "survival" }] } });
  assert.deepEqual(t.queued.map(q => [q.actionId, q.text, q.cancel]), [["a1", "Gate Field: 3 days", "Cancel and get the days back"], ["a2", "Gate Marsh: 1 day", "Cancel and get the days back"]]);
  assert.deepEqual(t.list.cards.map(c => c.queued), ["Queued", "Queued"]);
  assert.deepEqual(tab().queued, []);
});

test("search: on with a scene and a token (or when it cannot be told), off with a reason otherwise", () => {
  assert.deepEqual(tab().search.button, { text: "Search the area", disabled: false, reason: null });
  assert.equal(tab({ explore: { scene: { open: true, hasToken: null } } }).search.button.disabled, false, "cannot tell: the server decides");
  assert.deepEqual(tab({ explore: { scene: { open: false, hasToken: null } } }).search.button, { text: "Search the area", disabled: true, reason: "Open the scene you're on first." });
  assert.equal(tab({ explore: { scene: { open: true, hasToken: false } } }).search.button.reason, "Gate Ann has no token on this scene.");
  assert.match(tab().search.note, /one search of each scene/);
});

test("things you've spotted: names only; none yet says so", () => {
  assert.deepEqual(tab().list.spotted, { heading: "Things you've spotted", items: [], empty: "Nothing spotted yet.", emptyLine: "Searching the area can turn things up." });
  const some = tab({ explore: { spotted: [{ id: "t1", name: "Gate Herb Patch" }, { id: "t2", name: "Gate Ore Vein" }] } }).list.spotted;
  assert.deepEqual([some.items.map(i => i.name), some.empty], [["Gate Herb Patch", "Gate Ore Vein"], null]);
});

test("the request for the Queue button: the region, the skill and the days, never force combat; null while the button is off", () => {
  const facts = exploreFacts();
  assert.equal(exploreRequest(facts, exploreState({ regionId: "gate-field" })), null, "no skill yet");
  assert.deepEqual(exploreRequest(facts, exploreState({ regionId: "gate-field", exploreSkill: "survival", exploreDays: 4 })), { region: "gate-field", skill: "survival", days: 4, name: "Gate Field" });
  assert.deepEqual(Object.keys(exploreRequest(facts, exploreState({ regionId: "gate-marsh" }))).sort(), ["days", "name", "region", "skill"], "no forceCombat key: the Hub never sets it");
  assert.equal(exploreRequest(exploreFacts({ downtime: { open: false, participant: false } }), exploreState({ regionId: "gate-marsh" })), null);
});

test("the drawing: both panes, escaped names, a reason for every off button, every button a real button", () => {
  const page = html({ explore: { spotted: [{ id: "t1", name: "<b>Bold</b> Patch" }], regions: [{ ...FIELD, name: "A <i>Field</i> & Co" }, MARSH], queued: [{ actionId: "a1", regionId: "gate-field", regionName: "A <i>Field</i> & Co", days: 2, skill: "nature" }] } }, { regionId: "gate-field" });
  assert.match(page, /Where you can explore/);
  assert.match(page, /A &lt;i&gt;Field&lt;\/i&gt; &amp; Co/);
  assert.match(page, /&lt;b&gt;Bold&lt;\/b&gt; Patch/);
  assert.doesNotMatch(page, /<b>Bold|<i>Field/);
  for (const action of ["select-region", "set-explore-skill", "explore-days-down", "explore-days-up", "queue-explore", "cancel-queued", "search-area"]) assert.match(page, new RegExp(`data-action="${action}"`), action);
  assert.match(page, /aria-disabled="true"[^>]*aria-describedby="why-explore"|aria-describedby="why-explore"[^>]*aria-disabled="true"/, "Queue is off with its reason on screen");
  assert.match(page, /id="why-explore" class="pfp-why">Choose a skill to roll with first\./);
  assert.match(page, /Things you&#39;ve spotted/);
  assert.match(page, /Waiting on the GM/);
  assert.equal((page.match(/<button/g) ?? []).length, (page.match(/<\/button>/g) ?? []).length);
});

test("every Explore string is plain: no difficulty wording (DC, odds, percent, chance)", () => {
  const strings = Object.entries(S).filter(([key]) => /^(explore|search|spotted|pickRegion|dangerPill|reasonPickRegion)/.test(key)).flatMap(([, v]) => (typeof v === "function" ? [v(1, 2), v("Gate Field", 3), v(2)].filter(x => typeof x === "string") : typeof v === "object" ? Object.values(v) : [v]));
  assert.ok(strings.length > 20);
  for (const text of strings) assert.doesNotMatch(String(text), DIFFICULTY_WORDS, `"${text}" talks about difficulty`);
  assert.deepEqual(tabRow("explore").find(t => t.id === "explore"), { id: "explore", label: "Explore", working: true, text: "Explore", selected: true });
});

test("LEAK SCAN: a DC, a spawn table, a Perception DC, a tier, a charge count and an encounter chance planted in the region, the spotted node and the queue row never reach the model or the HTML", () => {
  const CANARY = 7731;
  const dirty = {
    regions: [{ ...FIELD, explorationDC: CANARY, spawnTable: [{ nodeType: "canary-node", tier: CANARY, weight: 1 }], encounterChance: CANARY, dc: CANARY, odds: { canary: CANARY } }],
    spotted: [{ id: "t1", name: "Gate Herb Patch", tier: CANARY, perceptionDC: CANARY, charges: CANARY, reservedCharges: CANARY, nodeType: "canary-node", dc: CANARY }],
    queued: [{ actionId: "a1", regionId: "gate-field", regionName: "Gate Field", days: 2, skill: "nature", dc: CANARY, odds: CANARY, chances: CANARY }]
  };
  const facts = exploreFacts({ explore: dirty }), state = exploreState({ regionId: "gate-field", exploreSkill: "nature" });
  const model = JSON.stringify(hubModel(facts, state)), page = renderHubMain(hubModel(facts, state));
  for (const [what, text] of [["model", model], ["html", page]]) {
    assert.doesNotMatch(text, new RegExp(String(CANARY)), `${what} carries a planted number`);
    assert.doesNotMatch(text, /canary|explorationDC|spawnTable|perceptionDC|encounterChance|reservedCharges|\"tier\"|\"dc\"|odds|chances/i, `${what} carries a planted field`);
  }
});

test("emptyState has the Explore fields at their start values", () => {
  const state = emptyState();
  assert.deepEqual([state.regionId, state.exploreSkill, state.exploreDays], [null, null, null]);
});
