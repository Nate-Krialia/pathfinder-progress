/**
 * Explore slice 2, the gather the Hub queues (the existing relayed `queueSubmit` "gather"): a damaged expedition state gives a player ONE neutral line and writes nothing; a failure puts back only the
 * gather's own claim; the sender is the socket's, never the payload's. Through the real main.js in the fake Foundry.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { M, addNode, as, env, gatherCall, getApi, nodeOf, pendingOf, snapshot, world } from "./fake-world.js";

const api = () => getApi();
const handler = name => env.handlers.get(name);
const fromSocket = userId => ({ socketdata: { userId } });
const NEUTRAL = "Not available right now";
const gathers = w => pendingOf(w.ann).filter(a => a.type === "gather");

/** A node Ann can gather from: revealed, three charges, on The Table where she stands. */
async function nodeWorld(over = {}) {
  const w = await world({ downtime: 12 });
  const { token } = await addNode(w.table, { revealed: true, charges: 3, ...over }, { name: "Herb Patch" });
  return { w, token };
}

test("GATHER DAMAGED STATE: a player's gather is refused with one neutral line, nothing is claimed or queued, and the damaged value is kept as it is", async () => {
  const { w, token } = await nodeWorld();
  const first = await gatherCall(w.annUser, w.ann, token, w.table);                    // first: it works (the node, the skill and the character are fine), so the refusal below is the damage
  assert.equal(nodeOf(token).reservedCharges, 1);
  await as(w.annUser, () => api().queue.cancel(w.ann, first.id));
  assert.equal(nodeOf(token).reservedCharges, undefined, "back to nothing claimed");
  env.values.explorationState = ["damaged on purpose"];
  const nodeBefore = structuredClone(nodeOf(token));
  const actorBefore = JSON.stringify(w.ann.flags);
  const quiet = console.error; console.error = () => {};
  try {
    await assert.rejects(gatherCall(w.annUser, w.ann, token, w.table), new RegExp(`^Error: ${NEUTRAL}$`));
  } finally { console.error = quiet; }
  assert.deepEqual(nodeOf(token), nodeBefore, "the node was not touched");
  assert.equal(JSON.stringify(w.ann.flags), actorBefore, "the character was not touched");
  assert.deepEqual(env.values.explorationState, ["damaged on purpose"], "not overwritten");
  assert.deepEqual(Object.keys(env.values.tagBackup ?? {}), ["explorationState"], "one backup");
  assert.equal(gathers(w).length, 0);
  // the GM is told the real reason
  console.error = () => {};
  try { await assert.rejects(as(w.gm, () => api().queue.submit(w.ann, "gather", { sceneId: w.table.id, tokenId: token.id, skill: "nature" })), /expedition state is damaged/); } finally { console.error = quiet; }
  // repair, and the same gather works again
  await as(w.gm, () => api().explore.repair({ reset: true }));
  assert.ok((await gatherCall(w.annUser, w.ann, token, w.table)).id, "queued after the repair");
});

test("GATHER SPOOF: a Player who puts the GM's id in the payload is still Bob; Ann's real call, with every precondition met, queues", async () => {
  const { w, token } = await nodeWorld();
  const body = { actorId: w.ann.id, type: "gather", params: { sceneId: w.table.id, tokenId: token.id, skill: "nature" } };
  const before = snapshot(w);
  for (const claimed of [w.gm.id, w.annUser.id]) {
    const result = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.bobUser.id), { ...body, userId: claimed }));
    assert.deepEqual(result, { __relay: "refused", message: "submit: Bob does not own Ann" }, `payload claims ${claimed}`);
  }
  assert.equal(snapshot(w), before, "nothing claimed");
  const ok = await as(w.gm, () => handler("queueSubmit").call(fromSocket(w.annUser.id), { ...body, userId: w.bobUser.id }));
  assert.equal(ok?.__relay, undefined, "Ann's own gather, whatever id the payload carries");
  assert.equal(gathers(w).length, 1);
  assert.equal(nodeOf(token).reservedCharges, 1);
});

test("GATHER FAILURE: when the queue write fails, only the gather's own claim is put back; another key changed meanwhile survives", async () => {
  const { w, token } = await nodeWorld();
  const real = w.ann.update.bind(w.ann);
  let thrown = false;
  w.ann.update = async (...args) => {
    if (!thrown) {
      thrown = true;
      await token.update({ [`flags.${M}.node.discoveredBy`]: ["someone-else"] });          // another writer changes another key of the node while we hold our claim
      throw new Error("the actor write failed");
    }
    return real(...args);
  };
  await assert.rejects(as(w.gm, () => api().queue.submit(w.ann, "gather", { sceneId: w.table.id, tokenId: token.id, skill: "nature" })), /the actor write failed/);
  w.ann.update = real;
  assert.equal(nodeOf(token).reservedCharges, undefined, "our claim is gone");
  assert.deepEqual(nodeOf(token).discoveredBy, ["someone-else"], "the other writer's change was not written back over");
  assert.equal(gathers(w).length, 0);
});
