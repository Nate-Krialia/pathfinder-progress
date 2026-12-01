/**
 * Explore hardening (slice 4). Finding 1: the explore submit is RELAYED to the GM client (the sender is socketlib's, never the payload's) and runs under the actor's lock, so it can no longer lose a
 * write to the GM's resolve of the same character. Finding 2: runSearch's knownNodes read-modify-write takes the actor lock. Finding 3: a damaged explorationState is refused, backed up once and
 * repairable. Through the real main.js in the fake Foundry.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addNode, as, env, getApi, pendingOf, snapshot, world } from "./fake-world.js";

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
  await as(w.gm, () => api().setDays(w.ann, 12));                      // days to spare, so only the closed downtime can refuse
  const closed = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.annUser.id), { ...body, userId: w.gm.id }));
  assert.match(closed?.message ?? "", /^Downtime isn't open right now$/, "refused for the closed downtime: the GM's override did not apply to Ann");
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

// Finding 2 -------------------------------------------------------------------------------------------------------------------------------------------
const roll = total => ({ total, dice: [{ faces: 20, results: [{ result: 15, active: true }] }], options: {} });
const known = w => w.ann.getFlag(M, "knownNodes") ?? [];

test("SEARCH LOCK: two searches by one character on two scenes at once keep both knownNodes entries", async () => {
  const w = await world({ downtime: 12 });
  await w.other.createEmbeddedDocuments("Token", [{ name: "Ann", actorId: w.ann.id, x: 0, y: 0 }]);          // Ann stands on both scenes
  await addNode(w.table, { revealed: false, perceptionDC: 5 }, { name: "Herb Patch A" });
  await addNode(w.other, { revealed: false, perceptionDC: 5 }, { name: "Herb Patch B" });
  w.ann.perceptionRolls.push(roll(60), roll(60));
  const restore = slowWrites(w.ann, 25);
  const [a, b] = await Promise.all([
    as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.table.id })),
    as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.other.id }))
  ]);
  restore();
  assert.deepEqual([a.spotted, b.spotted], [["Herb Patch A"], ["Herb Patch B"]]);
  assert.deepEqual(known(w).map(n => n.name).sort(), ["Herb Patch A", "Herb Patch B"], "both nodes are in the character's list");
});

test("SEARCH LOCK: the knownNodes write waits for the actor's lock", async () => {
  const w = await world({ downtime: 12 });
  await addNode(w.table, { revealed: false, perceptionDC: 5 }, { name: "Herb Patch A" });
  w.ann.perceptionRolls.push(roll(60));
  const { actorKey, withLock } = await import("../scripts/queue/lock.js");
  let release;
  const held = withLock(actorKey(w.ann), () => new Promise(r => { release = r; }));
  await tick(0);
  let done = false;
  const running = as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.table.id })).then(r => { done = true; return r; });
  await tick(40);
  assert.equal(done, false, "the search waits while something else holds the actor's lock");
  assert.deepEqual(known(w), []);
  release(); await held;
  assert.deepEqual((await running).spotted, ["Herb Patch A"]);
  assert.equal(known(w).length, 1);
});

// Finding 3 -------------------------------------------------------------------------------------------------------------------------------------------
const STATE = "explorationState";
const setRaw = (w, value) => { env.values[STATE] = value; };
const backups = () => (env.values.tagBackup ?? {});
const SEARCH_OFF = "Searching isn't available right now. Ask the GM.";
const quiet = async fn => { const log = console.error; console.error = () => {}; try { return await fn(); } finally { console.error = log; } };

async function damagedWorld(raw = "a string where the scenes should be") {
  const w = await world({ downtime: 12 });
  await addNode(w.table, { revealed: false, perceptionDC: 5 }, { name: "Herb Patch A" });
  w.ann.perceptionRolls.push(roll(60));
  setRaw(w, raw);
  return w;
}

test("DAMAGED STATE: a search by a player is refused in plain words, uses nothing up, reveals nothing, and the damaged value is not overwritten", async () => {
  const w = await damagedWorld();
  const warned = []; globalThis.ui.notifications.warn = m => warned.push(m);
  const result = await quiet(() => as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.table.id })));
  assert.deepEqual(result, { __relay: "refused", message: SEARCH_OFF });
  assert.doesNotMatch(result.message, /damag|broken|corrupt/i, "a player never sees the word damaged");
  assert.equal(env.values[STATE], "a string where the scenes should be", "the damaged value is untouched");
  assert.deepEqual(known(w), []);
  assert.equal(w.ann.perceptionRolls.length, 1, "no Perception roll was spent");
  assert.equal(Object.keys(backups()).join(), "explorationState", "one copy of the raw value was kept");
  assert.equal(JSON.parse(backups().explorationState), "a string where the scenes should be");
  assert.equal(warned.length, 1, "the GM was told, once");
  assert.match(warned[0], /expedition state is damaged/);
  // a second and third attempt: still refused, still one backup, still one warning
  for (let i = 0; i < 2; i++) await quiet(() => as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.table.id })));
  assert.equal(warned.length, 1, "told once, not on every attempt");
  assert.equal(Object.keys(backups()).length, 1);
  // damaged again in a different way: the FIRST copy is still the one kept (a backup is never replaced)
  setRaw(w, "a different damage");
  await quiet(() => as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.table.id })));
  assert.equal(JSON.parse(backups().explorationState), "a string where the scenes should be");
  globalThis.ui.notifications.warn = () => {};
});

test("DAMAGED STATE: clear map and reset searches refuse (clear map before it deletes a token), and nothing is overwritten", async () => {
  const w = await damagedWorld([1, 2, 3]);
  const tokensBefore = w.table.tokens.length;
  await quiet(async () => {
    await assert.rejects(as(w.gm, () => api().clearMap(w.table)), /expedition state is damaged/);
    await assert.rejects(as(w.gm, () => api().resetSearches(w.table)), /expedition state is damaged/);
  });
  assert.deepEqual(env.values[STATE], [1, 2, 3], "not overwritten");
  assert.equal(w.table.tokens.length, tokensBefore, "clear map deleted no token");
  assert.equal(Object.keys(backups()).length, 1, "one backup only");
});

test("DAMAGED STATE: a scene record that is not a record is damage too, and repair keeps the sound scenes and drops the broken one", async () => {
  const w = await damagedWorld({ good: { searches: { a1: 5 } }, broken: "oops" });
  await quiet(() => assert.rejects(as(w.gm, () => api().resetSearches(w.table)), /damaged/));
  const result = await as(w.gm, () => api().explore.repair());
  assert.deepEqual(result, { repaired: true, dropped: ["broken"] });
  assert.deepEqual(env.values[STATE], { good: { searches: { a1: 5 } } });
  assert.equal(JSON.parse(backups().explorationState).broken, "oops", "the raw copy was kept first");
  assert.deepEqual(await as(w.gm, () => api().explore.repair()), { repaired: false, dropped: [] }, "a healthy state is left alone");
  // and searching works again (the search the GM roll above spent no attempt)
  const found = await as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.table.id }));
  assert.deepEqual(found.spotted, ["Herb Patch A"]);
});

test("DAMAGED STATE: an unknown outer shape is not salvaged unless { reset: true }; players cannot repair", async () => {
  const w = await damagedWorld("garbage");
  await assert.rejects(as(w.annUser, () => api().explore.repair()), /GM only/);
  await assert.rejects(as(w.gm, () => api().explore.repair()), /unknown shape[\s\S]*repair\(\{ reset: true \}\)/);
  assert.equal(env.values[STATE], "garbage");
  assert.deepEqual(await as(w.gm, () => api().explore.repair({ reset: true })), { repaired: true, dropped: [] });
  assert.deepEqual(env.values[STATE], {});
  assert.equal(JSON.parse(backups().explorationState), "garbage", "the raw copy stays in the backup");
});

test("DAMAGED STATE: a healthy or unset state behaves exactly as before (no backup, no warning)", async () => {
  const w = await world({ downtime: 12 });
  await addNode(w.table, { revealed: false, perceptionDC: 5 }, { name: "Herb Patch A" });
  w.ann.perceptionRolls.push(roll(60));
  const warned = []; globalThis.ui.notifications.warn = m => warned.push(m);
  const found = await as(w.gm, () => handler("search").call(fromSocket(w.annUser.id), { actorId: w.ann.id, sceneId: w.table.id }));
  assert.deepEqual(found.spotted, ["Herb Patch A"]);
  assert.deepEqual(Object.keys(backups()), []);
  assert.deepEqual(warned, []);
  globalThis.ui.notifications.warn = () => {};
});
