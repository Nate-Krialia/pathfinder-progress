/**
 * Slice 1 of the Hub's Explore tab: api.explore.spotted(actor), the "Things you've spotted" list. Owner or GM only; names only; a node whose token is gone is skipped;
 * the scene's tokens are asked by id and never listed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { M, as, getApi, world } from "./fake-world.js";

const api = () => getApi();
const entry = (token, extra = {}) => ({ sceneId: token.parent?.id ?? "s", tokenId: token.id, name: token.name, nodeType: "herb", tier: 3, at: 1, ...extra });

async function sceneWith(w, names) {
  const scene = await Scene.create({ name: "Spotted Field", width: 500, height: 500, grid: { size: 100 }, flags: {} });
  const tokens = [];
  for (const name of names) { const [t] = await scene.createEmbeddedDocuments("Token", [{ name, x: 0, y: 0, flags: {} }]); t.parent = scene; tokens.push(t); }
  return { scene, tokens };
}
const known = (actor, entries) => actor.update({ [`flags.${M}.knownNodes`]: entries });

test("api.explore.spotted gives id, name, scene id and the node type's NAME, and nothing else (no tier, no node type id, no time)", async () => {
  const w = await world({ iron: 0, fang: 0 });
  const { scene, tokens } = await sceneWith(w, ["Playtest Herb Patch", "Playtest Ore Vein"]);
  await known(w.ann, [entry(tokens[0], { nodeType: "herb" }), entry(tokens[1], { nodeType: "ore", tier: 5 })]);
  const list = as(w.annUser, () => api().explore.spotted(w.ann));
  assert.deepEqual(list, [
    { id: tokens[0].id, name: "Playtest Herb Patch", sceneId: scene.id, nodeTypeName: api().definitions.nodeType.get("herb").name },
    { id: tokens[1].id, name: "Playtest Ore Vein", sceneId: scene.id, nodeTypeName: api().definitions.nodeType.get("ore").name }
  ]);
  assert.ok(list.every(item => Object.keys(item).sort().join() === "id,name,nodeTypeName,sceneId"), "exactly these four fields");
  assert.doesNotMatch(JSON.stringify(list), /tier|"at"|"herb"|"ore"|perception|dc/i);
});

test("a node whose token no longer exists (depleted, or cleared) is skipped; the others stay; a node type the client does not hold gives a null name", async () => {
  const w = await world({ iron: 0, fang: 0 });
  const { scene, tokens } = await sceneWith(w, ["Gone Patch", "Still Here", "Odd Patch"]);
  await known(w.ann, [entry(tokens[0]), entry(tokens[1]), entry(tokens[2], { nodeType: "no-such-type" })]);
  await scene.deleteEmbeddedDocuments("Token", [tokens[0].id]);
  assert.deepEqual(as(w.annUser, () => api().explore.spotted(w.ann)).map(n => [n.name, n.nodeTypeName === null]), [["Still Here", false], ["Odd Patch", true]]);
});

test("Clear map empties the list (it clears the character's knownNodes)", async () => {
  const w = await world({ iron: 0, fang: 0 });
  const { scene, tokens } = await sceneWith(w, ["A Patch"]);
  await known(w.ann, [entry(tokens[0])]);
  assert.equal(as(w.annUser, () => api().explore.spotted(w.ann)).length, 1);
  await as(w.gm, () => api().clearMap(scene));
  assert.deepEqual(as(w.annUser, () => api().explore.spotted(w.ann)), []);
});

test("a scene this client cannot read says nothing about its tokens: the node is kept (only a readable scene can say a token is gone)", async () => {
  const w = await world({ iron: 0, fang: 0 });
  await known(w.ann, [{ sceneId: "no-such-scene", tokenId: "t1", name: "Far Patch", nodeType: "herb", tier: 2, at: 1 }]);
  assert.deepEqual(as(w.annUser, () => api().explore.spotted(w.ann)).map(n => n.name), ["Far Patch"]);
});

test("it asks the scene about ONE token by id and never lists the scene's tokens or reads a token's flags", async () => {
  const w = await world({ iron: 0, fang: 0 });
  const { scene, tokens } = await sceneWith(w, ["A Patch", "A Hidden Thing"]);
  await known(w.ann, [entry(tokens[0])]);
  const real = scene.tokens, touched = [];
  scene.tokens = new Proxy(real, { get(target, prop) { if (!["get", "constructor"].includes(String(prop))) touched.push(String(prop)); const v = Reflect.get(target, prop); return typeof v === "function" ? v.bind(target) : v; } });
  try { assert.deepEqual(as(w.annUser, () => api().explore.spotted(w.ann)).map(n => n.name), ["A Patch"]); } finally { scene.tokens = real; }
  assert.deepEqual(touched, [], `only .get was used; also touched: ${touched.join(", ")}`);
  tokens.forEach(t => { t.getFlag = () => { throw new Error("a token's flags were read"); }; });
  assert.equal(as(w.annUser, () => api().explore.spotted(w.ann)).length, 1);
});

test("owner or GM only: another player is refused, the GM may read anyone's", async () => {
  const w = await world({ iron: 0, fang: 0 });
  const { tokens } = await sceneWith(w, ["A Patch"]);
  await known(w.ann, [entry(tokens[0])]);
  assert.throws(() => as(w.bobUser, () => api().explore.spotted(w.ann)), /You can only read the spotted nodes of a character you own\./);
  assert.equal(as(w.gm, () => api().explore.spotted(w.ann)).length, 1);
});

test("junk and duplicate entries are skipped, a damaged (non-list) flag reads as empty and is not written", async () => {
  const w = await world({ iron: 0, fang: 0 });
  const { tokens } = await sceneWith(w, ["A Patch"]);
  await known(w.ann, [entry(tokens[0]), entry(tokens[0]), null, { name: "No ids" }, { sceneId: "s", tokenId: 5, name: "Bad id" }]);
  assert.deepEqual(as(w.annUser, () => api().explore.spotted(w.ann)).map(n => n.name), ["A Patch"]);
  await known(w.ann, "this is not a list");
  const warn = console.warn; console.warn = () => {};
  try { assert.deepEqual(as(w.annUser, () => api().explore.spotted(w.ann)), []); } finally { console.warn = warn; }
  assert.equal(w.ann.getFlag(M, "knownNodes"), "this is not a list", "left exactly as it was");
});
