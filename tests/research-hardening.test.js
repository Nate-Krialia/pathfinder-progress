/**
 * Research hardening. Finding 1: the research submit (the Hub's Queue checks) is RELAYED to the GM client (sender from socketlib, never the payload) and runs under the actor's lock, so it can no
 * longer lose a write to the GM's resolve of the same character. Finding 2: clearMap's knownNodes writes take each character's actor lock. Through the real main.js in the fake Foundry.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addNode, as, env, getApi, pendingOf, snapshot, world } from "./fake-world.js";

const api = () => getApi();
const M = "pathfinder-progress";
const LONGSWORD = "longsword-basic";
const PROJECT = `unlock-${LONGSWORD}`;
const handler = name => env.handlers.get(name);
const fromSocket = userId => ({ socketdata: { userId } });
const tick = ms => new Promise(r => setTimeout(r, ms));
const submit = (w, params = { projectId: PROJECT, skill: "crafting" }, days = 1, user = w.annUser, actor = w.ann) => as(user, () => api().queue.submit(actor, "research", params, days));
const researches = w => pendingOf(w.ann).filter(a => a.type === "research");
const free = w => as(w.annUser, () => api().days(w.ann));
const slowWrites = (actor, ms) => {
  const real = actor.update.bind(actor);
  actor.update = async (...args) => { await tick(ms); return real(...args); };
  return () => { actor.update = real; };
};
async function researchWorld(options = {}) {
  const w = await world({ downtime: 12, iron: 5, fang: 5, perClientDefinitions: true, ...options });
  await as(w.gm, () => api().startProject({ actor: w.ann, recipe: LONGSWORD }));
  await as(w.annUser, () => api().definitions.refresh());
  return w;
}

test("RESEARCH SUBMIT: a Player's submit goes through the relay and the write is made on the GM client (the old direct player write is gone)", async () => {
  const w = await researchWorld();
  const writers = [];
  const real = w.ann.update.bind(w.ann);
  w.ann.update = async (...args) => { writers.push(globalThis.game.user.isGM); return real(...args); };
  const action = await submit(w, undefined, 2);
  w.ann.update = real;
  assert.equal(action.type, "research");
  assert.deepEqual(writers, [true], "the actor was written by the GM client, once");
  assert.equal(researches(w).length, 1);
  assert.equal(await free(w), 10, "two days reserved");
  const direct = readFileSync("scripts/queue/store.js", "utf8").split("export async function submit")[1].split("// Reading")[0];
  assert.doesNotMatch(direct, /projects|studyProjects|rawList/, "queue.submit's own (player-side) path knows nothing about research projects: the check is only queued by the GM client");
});

test("RESEARCH SUBMIT: a Player who puts the GM's id (or Ann's) in the payload is still Bob; Ann with a forged GM id is still Ann (no GM override of a closed downtime)", async () => {
  const w = await researchWorld();
  const before = snapshot(w);
  const body = { actorId: w.ann.id, type: "research", params: { projectId: PROJECT, skill: "crafting" }, days: 1 };
  for (const claimed of [w.gm.id, w.annUser.id]) {
    const result = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.bobUser.id), { ...body, userId: claimed }));
    assert.equal(result?.__relay, "refused", `payload claims ${claimed}`);
    assert.match(result.message, /does not own Ann/);
  }
  assert.deepEqual(await as(w.gm, () => handler("queueSubmit").call(undefined, { ...body, userId: w.annUser.id })), { __relay: "refused", message: "This request did not say who is asking, so it was not done." });
  assert.equal(snapshot(w), before, "nothing changed");
  await as(w.gm, () => api().downtime.end({ force: true }));
  await as(w.gm, () => api().setDays(w.ann, 12));                      // days to spare, so only the closed downtime can refuse
  const closed = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.annUser.id), { ...body, userId: w.gm.id }));
  assert.match(closed?.message ?? "", /^Downtime isn't open right now$/, "refused for the closed downtime: the GM's override did not apply to Ann");
  assert.equal(researches(w).length, 0);
  await as(w.gm, () => api().downtime.start({ days: 12 }));
  const ok = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.annUser.id), { ...body, userId: w.bobUser.id }));
  assert.equal(ok?.__relay, undefined, "accepted: Ann's own submit, whatever id the payload carries");
  assert.equal(researches(w).length, 1);
});

test("RESEARCH SUBMIT: every refusal keeps its words, and a refusal writes nothing", async () => {
  const w = await researchWorld();
  await assert.rejects(submit(w, undefined, 0), /days must be a whole number of at least 1/);
  await assert.rejects(submit(w, { projectId: PROJECT, skill: "stealth" }), /skill "stealth" is not allowed for/);
  await assert.rejects(submit(w, { projectId: "no-such-project", skill: "crafting" }), /no project "no-such-project"/);
  await as(w.gm, () => api().setDays(w.ann, 1));
  await assert.rejects(submit(w, undefined, 2), /cannot reserve 2 day\(s\): only 1 unreserved/);
  await as(w.gm, () => api().setDays(w.ann, 12));
  await as(w.gm, () => api().downtime.end({ force: true }));
  await assert.rejects(submit(w), /^Error: Downtime isn't open right now$/);
  assert.equal(researches(w).length, 0, "no refusal wrote anything");
});

test("RESEARCH SUBMIT: with no GM connected a Player gets the plain message and nothing is written", async () => {
  const w = await researchWorld();
  const before = snapshot(w);
  env.noGM = true;
  await assert.rejects(submit(w), /The GM isn't connected right now, so this can't be done yet\./);
  env.noGM = false;
  assert.equal(snapshot(w), before);
});

test("RESEARCH SUBMIT LOCK: two submits and a GM resolve of the same character at the same time lose nothing", async () => {
  const w = await researchWorld();
  const first = await submit(w);                                                   // queued before the race; the GM resolves this one
  w.ann.rolls.push({ options: { degreeOfSuccess: 2 }, total: 18, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] });
  const restore = slowWrites(w.ann, 25);
  const [b, c, resolved] = await Promise.all([
    submit(w, undefined, 1),
    submit(w, undefined, 2),
    as(w.gm, () => api().queue.resolve(w.ann, first.id, { chat: false }))
  ]);
  restore();
  assert.equal(resolved.status, "resolved");
  assert.deepEqual(researches(w).map(a => a.id).sort(), [b.id, c.id].sort(), "both new checks are queued and the resolved one is gone");
  assert.equal(await free(w), 12 - 1 - 1 - 2, "the days add up: the resolved check spent its 1, the other two hold 3");
});

// Finding 2 -------------------------------------------------------------------------------------------------------------------------------------------
const roll = total => ({ total, dice: [{ faces: 20, results: [{ result: 15, active: true }] }], options: {} });
const known = w => w.ann.getFlag(M, "knownNodes") ?? [];

test("CLEAR MAP LOCK: clearMap and a search by the same character at the same time lose neither the clear nor the new entry", async () => {
  const w = await world({ downtime: 12 });
  await w.other.createEmbeddedDocuments("Token", [{ name: "Ann", actorId: w.ann.id, x: 0, y: 0 }]);          // Ann stands on both scenes
  const { token: old } = await addNode(w.table, { revealed: true }, { name: "Old Patch" });
  await addNode(w.other, { revealed: false, perceptionDC: 5 }, { name: "Herb Patch B" });
  await w.ann.setFlag(M, "knownNodes", [{ sceneId: w.table.id, tokenId: old.id, name: "Old Patch", nodeType: "herb", tier: 1, at: 1 }]);
  w.ann.perceptionRolls.push(roll(60));
  const restore = slowWrites(w.ann, 25);
  const [cleared, found] = await Promise.all([
    as(w.gm, () => api().clearMap(w.table)),
    as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.other.id }))
  ]);
  restore();
  assert.equal(cleared.knownNodesCleared, 1);
  assert.deepEqual(found.spotted, ["Herb Patch B"]);
  assert.deepEqual(known(w).map(n => n.name), ["Herb Patch B"], "the cleared scene's entry is gone and the new entry is kept, whichever finished first");
});

test("CLEAR MAP LOCK: the knownNodes write waits for the actor's lock", async () => {
  const w = await world({ downtime: 12 });
  const { token: old } = await addNode(w.table, { revealed: true }, { name: "Old Patch" });
  await w.ann.setFlag(M, "knownNodes", [{ sceneId: w.table.id, tokenId: old.id, name: "Old Patch", nodeType: "herb", tier: 1, at: 1 }]);
  const { actorKey, withLock } = await import("../scripts/queue/lock.js");
  let release;
  const held = withLock(actorKey(w.ann), () => new Promise(r => { release = r; }));
  await tick(0);
  let done = false;
  const running = as(w.gm, () => api().clearMap(w.table)).then(r => { done = true; return r; });
  await tick(40);
  assert.equal(done, false, "clear map waits while something else holds the actor's lock");
  assert.equal(known(w).length, 1);
  release(); await held;
  assert.equal((await running).knownNodesCleared, 1);
  assert.deepEqual(known(w), []);
});
