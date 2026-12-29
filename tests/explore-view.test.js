/**
 * Explore slice 2, the GM side: `exploreView` (scripts/exploration/view.js, api.explore.view). The player's view of the nodes a character spotted: id, scene id, the skills a node allows and ONE yes/no,
 * "available". The sender is the socket's own; the answer never carries a name, a tier, a DC, odds, a charge count or a reason.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { M, addNode, as, env, getApi, world } from "./fake-world.js";

const api = () => getApi();
const handler = name => env.handlers.get(name);
const fromSocket = userId => ({ socketdata: { userId } });
const view = (w, user = w.annUser) => as(user, () => api().explore.view(w.ann));
const entry = (token, extra = {}) => ({ sceneId: token.parent?.id ?? token._scene, tokenId: token.id, name: token.name, nodeType: "herb", tier: 1, at: 1, ...extra });

/** Ann has spotted a Herb Patch on The Table (she stands there) with `over` on its record. */
async function spotted(w, over = {}, { name = "Herb Patch", scene = w.table } = {}) {
  const { token } = await addNode(scene, { revealed: true, ...over }, { name });
  token.parent ??= scene;
  const list = w.ann.getFlag(M, "knownNodes") ?? [];
  await w.ann.update({ [`flags.${M}.knownNodes`]: [...list, entry(token, { sceneId: scene.id })] });
  return token;
}
const KEYS = ["available", "id", "sceneId", "skills"];

test("EXPLORE VIEW: the owner gets id, scene id, the allowed skills and available, and nothing else", async () => {
  const w = await world({ downtime: 12 });
  const token = await spotted(w);
  const nodes = await view(w);
  assert.equal(nodes.length, 1);
  assert.deepEqual(Object.keys(nodes[0]).sort(), KEYS);
  assert.deepEqual([nodes[0].id, nodes[0].sceneId, nodes[0].available], [token.id, w.table.id, true]);
  assert.ok(nodes[0].skills.length >= 1 && nodes[0].skills.every(s => typeof s === "string"));
});

test("EXPLORE VIEW SPOOF: a Player who puts the GM's id (or Ann's) in the payload is still Bob; Ann's own call returns the node", async () => {
  const w = await world({ downtime: 12 });
  await spotted(w);
  assert.equal((await view(w)).length, 1, "first: Ann's real call works, so a refusal below cannot be for a missing node or character");
  for (const claimed of [w.gm.id, w.annUser.id]) {
    const result = await as(w.gm, () => handler("exploreView").call(fromSocket(w.bobUser.id), { actorId: w.ann.id, userId: claimed }));
    assert.deepEqual(result, { __relay: "refused", message: "view: Bob does not own Ann" }, `payload claims ${claimed}`);
  }
  assert.deepEqual(await as(w.gm, () => handler("exploreView").call(undefined, { actorId: w.ann.id, userId: w.annUser.id })), { __relay: "refused", message: "This request did not say who is asking, so it was not done." });
  const ok = await as(w.gm, () => handler("exploreView").call(fromSocket(w.annUser.id), { actorId: w.ann.id, userId: w.bobUser.id }));
  assert.equal(ok.length, 1, "Ann with another id in the payload is still Ann");
  await assert.rejects(view(w, w.bobUser), /^Error: view: Bob does not own Ann$/, "through the api too");
  assert.deepEqual(env.handlerThrows, []);
});

test("EXPLORE VIEW LEAK SCAN: odd numbers planted on the node, its record and the spotted entry (a node that is NOT skipped) reach no part of the answer", async () => {
  const w = await world({ downtime: 12 });
  const token = await spotted(w, { charges: 4242, perceptionDC: 7733, reservedCharges: 1 });          // (tier 1: the only tier the test registry has a herb ladder for, so the node is fully read)
  await w.ann.update({ [`flags.${M}.knownNodes`]: [entry(token, { sceneId: w.table.id, tier: 7731, explorationDC: 7737, spawnTable: [7739], encounterChance: 7741, charges: 7743 })] });
  const nodes = await view(w);
  assert.equal(nodes.length, 1, "the planted node was not skipped");
  assert.deepEqual([nodes[0].available, nodes[0].skills.length > 0], [true, true], "and it was read in full (a described node with a free charge), so the planted record really went through the handler");
  const text = JSON.stringify(nodes);
  for (const canary of ["4242", "7731", "7733", "7737", "7739", "7741", "7743", "tier", "charges", "perceptionDC", "explorationDC", "spawnTable", "encounterChance", "Herb Patch", "herb"]) assert.ok(!text.includes(canary), `${canary} is not in the answer: ${text}`);
  assert.deepEqual(Object.keys(nodes[0]).sort(), KEYS);
  // the guard itself: a planted leak would be caught (self-test of the scan)
  assert.ok(JSON.stringify([{ ...nodes[0], tier: 7731 }]).includes("7731"), "the scan can see a planted value");
});

test("EXPLORE VIEW: a node with no free charge, one the character is not beside, and a hidden one all say the same single thing: available false", async () => {
  const w = await world({ downtime: 12 });
  await spotted(w, { charges: 2, reservedCharges: 2 }, { name: "Claimed Patch" });                       // every charge claimed by queued gathers
  await spotted(w, { revealed: false }, { name: "Hidden Patch" });
  await spotted(w, { state: "depleted", charges: 0 }, { name: "Spent Patch" });
  await spotted(w, {}, { name: "Far Patch", scene: w.other });                                              // Ann has no token on the other scene
  const nodes = await view(w);
  assert.equal(nodes.length, 4);
  assert.ok(nodes.every(n => n.available === false), JSON.stringify(nodes));
  assert.ok(nodes.every(n => Object.keys(n).sort().join() === KEYS.join()), "same shape for every reason");
});

test("EXPLORE VIEW: a node whose token is gone is left out, and a node found later shows up", async () => {
  const w = await world({ downtime: 12 });
  const gone = await spotted(w, {}, { name: "Gone Patch" });
  await gone.parent.deleteEmbeddedDocuments("Token", [gone.id]);
  assert.deepEqual(await view(w), []);
  await spotted(w, {}, { name: "New Patch" });
  assert.equal((await view(w)).length, 1);
});

test("EXPLORE VIEW: a damaged expedition state makes every node unavailable, and nothing is written or overwritten", async () => {
  const w = await world({ downtime: 12 });
  await spotted(w);
  env.values.explorationState = "damaged on purpose";
  const quiet = console.error; console.error = () => {};
  let nodes;
  try { nodes = await view(w); } finally { console.error = quiet; }
  assert.deepEqual(nodes.map(n => n.available), [false]);
  assert.equal(env.values.explorationState, "damaged on purpose", "not overwritten");
  assert.deepEqual(Object.keys(env.values.tagBackup ?? {}), ["explorationState"], "one backup");
});

test("EXPLORE VIEW: with no GM connected a player gets the plain message", async () => {
  const w = await world({ downtime: 12 });
  await spotted(w);
  env.noGM = true;
  try { await assert.rejects(view(w), /The GM isn't connected right now, so this can't be done yet\./); } finally { env.noGM = false; }
});
