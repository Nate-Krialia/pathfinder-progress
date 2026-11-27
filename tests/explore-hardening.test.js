/**
 * Explore hardening (slice 4). Finding 1: the explore submit is RELAYED to the GM client (the sender is socketlib's, never the payload's) and runs under the actor's lock, so it can no longer lose a
 * write to the GM's resolve of the same character. Finding 2: runSearch's knownNodes read-modify-write takes the actor lock. Finding 3: a damaged explorationState is refused, backed up once and
 * repairable. Through the real main.js in the fake Foundry.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { as, env, getApi, pendingOf, snapshot, world } from "./fake-world.js";

const api = () => getApi();
const M = "pathfinder-progress";
const handler = name => env.handlers.get(name);
const fromSocket = userId => ({ socketdata: { userId } });
const tick = ms => new Promise(r => setTimeout(r, ms));
const submit = (w, params = { region: "oak-wood", skill: "survival" }, days = 2, user = w.annUser, actor = w.ann) => as(user, () => api().queue.submit(actor, "explore", params, days));
const explores = w => pendingOf(w.ann).filter(a => a.type === "explore");
const free = w => as(w.annUser, () => api().days(w.ann));

/** A world where Ann (a player) stands on a scene tagged for Oak Wood. */
async function exploreWorld(options = {}) {
  const w = await world({ downtime: 12, perClientDefinitions: true, ...options });
  await as(w.gm, () => api().tagScene(w.table, "oak-wood"));
  await as(w.gm, () => api().placeAnchors(8, { scene: w.table }));
  await as(w.annUser, () => api().definitions.refresh());
  return w;
}
/** Make every write to the actor take a while, so two overlapping read-modify-writes really overlap. */
const slowWrites = (actor, ms) => {
  const real = actor.update.bind(actor);
  actor.update = async (...args) => { await tick(ms); return real(...args); };
  return () => { actor.update = real; };
};

test("EXPLORE SUBMIT: a Player's submit goes through the relay and the write is made on the GM client (the old direct player write is gone)", async () => {
  const w = await exploreWorld();
  const writers = [];
  const real = w.ann.update.bind(w.ann);
  w.ann.update = async (...args) => { writers.push(globalThis.game.user.isGM); return real(...args); };
  const action = await submit(w);
  w.ann.update = real;
  assert.equal(action.type, "explore");
  assert.deepEqual(writers, [true], "the actor was written by the GM client, once");
  assert.equal(explores(w).length, 1);
  assert.equal(await free(w), 10, "two days reserved");
  const direct = readFileSync("scripts/queue/store.js", "utf8").split("export async function submit")[1].split("// Reading")[0];
  assert.doesNotMatch(direct, /poolFor|region|refreshDefinitions/, "queue.submit's own (player-side) path knows nothing about regions: the expedition is only queued by the GM client");
});

test("EXPLORE SUBMIT: a Player who puts the GM's id (or Ann's) in the payload is still Bob; Ann with a forged GM id is still Ann (no GM override of a closed downtime)", async () => {
  const w = await exploreWorld();
  const before = snapshot(w);
  const body = { actorId: w.ann.id, type: "explore", params: { region: "oak-wood", skill: "survival" }, days: 2 };
  for (const claimed of [w.gm.id, w.annUser.id]) {
    const result = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.bobUser.id), { ...body, userId: claimed }));
    assert.equal(result?.__relay, "refused", `payload claims ${claimed}`);
    assert.match(result.message, /does not own Ann/);
  }
  assert.deepEqual(await as(w.gm, () => handler("queueSubmit").call(undefined, { ...body, userId: w.annUser.id })), { __relay: "refused", message: "This request did not say who is asking, so it was not done." });
  assert.equal(snapshot(w), before, "nothing changed");
  // Ann, with the GM's id in the payload, is Ann: closed downtime still stops her
  await as(w.gm, () => api().downtime.end({ force: true }));
  const closed = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.annUser.id), { ...body, userId: w.gm.id }));
  assert.equal(closed?.__relay, "refused", "the GM's override did not apply to Ann");
  assert.equal(explores(w).length, 0);
  // and Ann's own submit through the relay, whatever id the payload carries, is Ann's
  await as(w.gm, () => api().downtime.start({ days: 12 }));
  const ok = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.annUser.id), { ...body, userId: w.bobUser.id }));
  assert.equal(ok?.__relay, undefined, "accepted");
  assert.equal(explores(w).length, 1);
});

test("EXPLORE SUBMIT: every refusal keeps its words, and a refusal writes nothing", async () => {
  const w = await exploreWorld();
  await assert.rejects(submit(w, { region: "oak-wood", skill: "survival" }, 1), /"Oak Wood" takes at least 2 day\(s\) to explore \(got 1\)/);
  await assert.rejects(submit(w, { region: "oak-wood", skill: "survival" }, 11), /an expedition lasts at most 10 days \(got 11\)/);
  await assert.rejects(submit(w, { region: "no-such-place", skill: "survival" }), /there is no region "no-such-place" you can explore from where your characters are/);
  await assert.rejects(submit(w, { region: "oak-wood", skill: "arcana" }), /skill/i);
  await as(w.gm, () => api().tagScene(w.other, "barren-ridge"));
  await as(w.annUser, () => api().definitions.refresh());
  await assert.rejects(submit(w, { region: "barren-ridge", skill: "survival" }), /there is no region "barren-ridge" you can explore from where your characters are/, "a region tagged only on a scene Ann is not on is not hers to explore");
  await as(w.gm, () => api().setDays(w.ann, 1));
  await assert.rejects(submit(w), /cannot reserve 2 day\(s\): only 1 unreserved/);
  await as(w.gm, () => api().setDays(w.ann, 12));
  await as(w.gm, () => api().downtime.end({ force: true }));
  await assert.rejects(submit(w), /^Error: Downtime isn't open right now$/);
  assert.equal(explores(w).length, 0, "no refusal wrote anything");
});

test("EXPLORE SUBMIT: with no GM connected a Player gets the plain message and nothing is written", async () => {
  const w = await exploreWorld();
  const before = snapshot(w);
  env.noGM = true;
  await assert.rejects(submit(w), /The GM isn't connected right now, so this can't be done yet\./);
  env.noGM = false;
  assert.equal(snapshot(w), before);
});

test("EXPLORE SUBMIT LOCK: two submits and a GM resolve of the same character at the same time lose nothing", async () => {
  const w = await exploreWorld();
  const first = await submit(w);                                                   // queued before the race; the GM resolves this one
  const restore = slowWrites(w.ann, 25);
  const [b, c, resolved] = await Promise.all([
    submit(w, { region: "oak-wood", skill: "survival" }, 2),
    submit(w, { region: "oak-wood", skill: "nature" }, 3),
    as(w.gm, () => api().queue.resolve(w.ann, first.id, { chat: false, degree: "success" }))
  ]);
  restore();
  assert.equal(resolved.status, "resolved");
  assert.deepEqual(explores(w).map(a => a.id).sort(), [b.id, c.id].sort(), "both new expeditions are queued and the resolved one is gone");
  assert.equal(await free(w), 12 - 2 - 2 - 3, "the days add up: the resolved expedition spent its 2, the other two hold 5");
});
