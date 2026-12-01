/**
 * Foundry-bound exploration: scene tags, anchors and node tokens, the shared Resource Node actor,
 * and the two halves of an expedition (planRun: roll and plan, writes nothing; applyPlan: write
 * the scene and return an undo). The rules live in plan.js, tokens.js and summary.js; the queue
 * (queue/store.js) decides when an expedition runs and commits the actor.
 *
 * Preparing a scene NEVER launches or activates it.
 */
import * as gmLog from "../gm-log.js";
import { EXPLORATION, MODULE_ID, NODE_ACTOR, NODE_FLAG, QUEUE_KEYS, TAGS } from "../config.js";
import { backUpOnce, reportDamaged } from "../backup.js";
import * as adapter from "../adapter/pf2e.js";
import { loadDefinitions } from "../data/validate.js";
import { DEFINITION_KINDS } from "../data/schemas.js";
import { makeAnchorRecord, makeNodeRecord } from "../gathering/node.js";
import { pickSkill } from "../gathering/resolve.js";
import { exploreOdds, planExpedition, rollEncounter, simulateExpeditions } from "./plan.js";
import { anchorTokenData, nodeTokenData, occupyUpdate, randomPositions, revealUpdate, vacateUpdate } from "./tokens.js";
import { formatGmSummary } from "./summary.js";
import { refusal, unwrap } from "../queue/relay.js";
import { undoAll } from "../queue/common.js";
import { esc } from "../queue/review.js";
import { actorKey, withLock, withLocks } from "../queue/lock.js";
import { noteNodesFound } from "../compendium/store.js";
import { SEARCHED_ALREADY_TEXT, SEARCH_OFF_TEXT, SEARCH_TEXT, searchMessage, spottedIds } from "./search.js";

/** A request that can never succeed as stated (the region no longer exists, the skill is not allowed). The queue refunds these. */
export class ExploreRefused extends Error {}

const requireGM = what => { if (!game.user.isGM) throw new Error(`${what}: GM only`); };
const rng = () => CONFIG.Dice.randomUniform();
const readRecord = doc => doc.getFlag(MODULE_ID, NODE_FLAG);
const listOf = value => (Array.isArray(value) ? value : []);

// Scenes --------------------------------------------------------------------------------------------
function sceneOf(ref) {
  const scene = ref === undefined ? globalThis.canvas?.scene : typeof ref === "string" ? (game.scenes.get(ref) ?? game.scenes.getName(ref)) : ref;
  if (!scene?.tokens) throw new Error(`no scene found${typeof ref === "string" ? ` for "${ref}"` : " (open a scene, or pass one)"}`);
  return scene;
}

const tagsOf = scene => listOf(scene.getFlag(MODULE_ID, EXPLORATION.sceneTagsFlag));

export async function tagScene(scene, tag) {
  requireGM("tagScene");
  if (typeof tag !== "string" || !tag.trim()) throw new Error("tagScene: give the tag as text, e.g. api.tagScene(scene, \"oak-wood\")");
  const doc = sceneOf(scene);
  await doc.setFlag(MODULE_ID, EXPLORATION.sceneTagsFlag, [...new Set([...tagsOf(doc), tag.trim()])]);
  return tagsOf(doc);
}

export async function untagScene(scene, tag) {
  requireGM("untagScene");
  const doc = sceneOf(scene);
  const next = tagsOf(doc).filter(t => t !== tag);
  if (next.length) await doc.setFlag(MODULE_ID, EXPLORATION.sceneTagsFlag, next);
  else await doc.unsetFlag(MODULE_ID, EXPLORATION.sceneTagsFlag);
  return next;
}

// GM-only per-scene state ---------------------------------------------------------------------------------
// One world setting keyed by scene id: { encounter, prepared[], searches{}, revealed[], depleted[] }. Nothing about an
// expedition is kept in a scene flag or shown in chat. (Foundry cannot enforce read access to settings or
// flags: this keeps the information out of every screen, which is an honor system, like recipe visibility.)
const emptySceneState = () => ({ encounter: null, prepared: [], searches: {}, revealed: [], depleted: [] });
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const rawState = () => game.settings.get(MODULE_ID, EXPLORATION.stateSetting);

/** What is wrong with the stored expedition state (plain sentences; empty = fine). Nothing saved is fine. */
export function stateProblems(raw) {
  if (raw === undefined || raw === null) return [];
  if (!isRecord(raw)) return ["the saved expedition state is not a list of scenes (an unknown shape)"];
  const broken = Object.entries(raw).filter(([, entry]) => !isRecord(entry)).map(([id]) => id);
  return broken.length ? [`${broken.length} scene record(s) are not records`] : [];
}

/** A damaged state is refused for every WRITE (it is never read as empty and then overwritten). Players never see this text: runSearch turns it into a plain refusal for them. */
export class ExplorationStateDamaged extends Error {
  constructor(problems) {
    super(`The saved expedition state is damaged (${problems.join("; ")}), so nothing about expeditions or searches can be saved until it is repaired. A copy is kept once in the "${TAGS.backupSetting}" setting under "explorationState". api.explore.repair() puts it right (it drops only the damaged records; { reset: true } starts it empty when its shape is unknown).`);
    this.name = "ExplorationStateDamaged";
  }
}

let damageSaid = false;
/** Keep the raw copy once (outside the lock) and tell the GM once per damaged load, in plain words. A player's client does neither (it cannot write a world setting). */
async function noticeDamaged(raw, problems) {
  if (!game.user.isGM) return;
  if (damageSaid) { await backUpOnce("explorationState", raw, "expedition state"); return; }
  damageSaid = true;
  await reportDamaged({
    kind: "explorationState", what: "expedition state", raw, problems,
    consoleText: "the saved expedition state is damaged: no search or expedition can be saved until it is repaired",
    note: "The saved expedition state is damaged, so searches and expeditions are switched off until it is repaired. A copy was kept. api.explore.repair() drops only the damaged records ({ reset: true } starts it empty when its shape is unknown)."
  });
}

/** For READING: a damaged state reads as empty here (nothing can be written, see changeSceneState), and the GM is told once. */
const readAllState = () => {
  const raw = rawState();
  const problems = stateProblems(raw);
  if (problems.length) { noticeDamaged(raw, problems).catch(() => {}); return {}; }
  damageSaid = false;
  return isRecord(raw) ? structuredClone(raw) : {};
};
export const sceneState = sceneId => ({ ...emptySceneState(), ...(readAllState()[sceneId] ?? {}) });
const isEmptyState = s => s.encounter === null && !s.prepared.length && !Object.keys(s.searches).length && !s.revealed.length && !s.depleted.length;

/**
 * Every change to the scene state is one read-modify-write under ONE lock (the setting holds every scene's state, so two scenes' changes share it too): read INSIDE the lock, change a copy,
 * await the write. `fn(state, existed)` returns the scene's new state, null to remove it, or undefined to change nothing. A LEAF lock: only this one setting is read and written inside it,
 * so it sits innermost (after node and actor). A failure path undoes only its OWN part of the state (see the callers), never a whole earlier snapshot.
 */
export const EXPLORATION_STATE_LOCK = "explorationState";
async function changeSceneState(sceneId, fn) {
  await assertStateWritable();
  return withLock(EXPLORATION_STATE_LOCK, async () => {
    const raw = rawState();
    const problems = stateProblems(raw);
    if (problems.length) throw new ExplorationStateDamaged(problems);          // damaged while we waited for the lock: the next attempt takes the backup
    const all = isRecord(raw) ? structuredClone(raw) : {};
    const next = fn({ ...emptySceneState(), ...(all[sceneId] ?? {}) }, sceneId in all);
    if (next === undefined) return;
    if (next === null) delete all[sceneId];
    else all[sceneId] = next;
    await game.settings.set(MODULE_ID, EXPLORATION.stateSetting, all);
  });
}

/** Refuse (before anything else is touched) when the stored state is damaged; the raw copy is kept once, BEFORE any lock (the backup is its own leaf lock). */
export async function assertStateWritable() {
  const raw = rawState();
  const problems = stateProblems(raw);
  if (!problems.length) return;
  await noticeDamaged(raw, problems);
  throw new ExplorationStateDamaged(problems);
}

/** Can the expedition state be written right now? (False while it is damaged; the GM is told once and the raw copy kept, as for any write.) */
export async function explorationStateUsable() {
  try { await assertStateWritable(); return true; } catch (error) { if (error instanceof ExplorationStateDamaged) return false; throw error; }
}

/**
 * GM: put a damaged expedition state right by keeping only its sound scene records. The raw value is kept in the backup first (once; outside the lock). A healthy or unset state is left alone.
 * An unknown outer shape cannot be salvaged scene by scene: that is refused unless { reset: true } (it then starts empty; the raw copy stays in the backup).
 */
export async function repairState({ reset = false } = {}) {
  requireGM("explore.repair");
  const first = rawState();
  if (!stateProblems(first).length) return { repaired: false, dropped: [] };
  await backUpOnce("explorationState", first, "expedition state");
  return withLock(EXPLORATION_STATE_LOCK, async () => {
    const raw = rawState();
    if (!stateProblems(raw).length) return { repaired: false, dropped: [] };
    if (!isRecord(raw) && !reset) throw new Error(`The saved expedition state has an unknown shape, so there is nothing to salvage scene by scene. A copy is kept in the "${TAGS.backupSetting}" setting. api.explore.repair({ reset: true }) starts it empty.`);
    const dropped = isRecord(raw) ? Object.keys(raw).filter(id => !isRecord(raw[id])) : [];
    await game.settings.set(MODULE_ID, EXPLORATION.stateSetting, isRecord(raw) ? Object.fromEntries(Object.entries(raw).filter(([id]) => !dropped.includes(id))) : {});
    damageSaid = false;
    return { repaired: true, dropped };
  });
}

/** Did the module put this node token here? (An explored node, or any token made from the shared Resource Node actor.) */
export function isModuleNode(token, record = readRecord(token)) {
  const nodeActorId = game.settings.get(MODULE_ID, NODE_ACTOR.setting) || null;
  return Boolean(record) && (record.source === "explored" || Boolean(nodeActorId && token.actorId === nodeActorId));
}

/**
 * A node ran out of charges: delete its token (its actor is the token's own, so it goes with it) and keep only a
 * small depleted record in the scene's GM-only state, for the audit and the Clear map counts. The anchor it stood on
 * stays occupied until Clear map, so nothing respawns there. If the token cannot be deleted, the record is taken back
 * and the node stays as a depleted token. Returns true when the token is gone. GM only.
 */
export async function retireNode(scene, token, { by = null } = {}) {
  requireGM("retireNode");
  const record = readRecord(token) ?? {};
  const entry = { tokenId: token.id, name: token.name, nodeType: record.nodeType ?? null, tier: record.tier ?? null, anchorId: record.anchorId ?? null, by, at: Date.now() };
  let existed = true;
  await changeSceneState(scene.id, (state, had) => { existed = had; return { ...state, depleted: [...state.depleted, entry] }; });
  try {
    await scene.deleteEmbeddedDocuments("Token", [token.id]);
  } catch (error) {
    // take back only this node's own record; whatever else the state holds stays
    await changeSceneState(scene.id, state => {
      const next = { ...state, depleted: state.depleted.filter(d => !(d.tokenId === entry.tokenId && d.at === entry.at)) };
      return !existed && isEmptyState(next) ? null : next;
    }).catch(() => {});
    console.error(`${MODULE_ID} | ${token.name} ran out of charges but its token could not be deleted; it stays as a depleted node`, error);
    return false;
  }
  return true;
}

/** The free anchors on a scene (not occupied by a node): [{ id, name, x, y, record, doc }]. */
function freeAnchors(scene) {
  return [...scene.tokens].map(doc => ({ doc, record: readRecord(doc) }))
    .filter(({ record }) => record?.state === "anchor" && !record.occupiedBy)
    .map(({ doc, record }) => ({ id: doc.id, name: doc.name, x: doc.x, y: doc.y, record, doc }));
}
const countAnchors = scene => [...scene.tokens].filter(doc => readRecord(doc)?.state === "anchor").length;

/** Every scene tagged with the region's tag, with its free anchors. */
export function poolFor(region) {
  return [...game.scenes].filter(scene => tagsOf(scene).includes(region.sceneTag)).map(scene => ({
    id: scene.id, name: scene.name, anchors: freeAnchors(scene), totalAnchors: countAnchors(scene), preparedCount: sceneState(scene.id).prepared.length
  }));
}

/** The scenes tagged for a region, with how many free anchors each has. GM only. */
export function scenesFor(api, regionId) {
  requireGM("scenesFor");
  const region = api.definitions?.region.get(regionId);
  if (!region) throw new Error(`scenesFor: unknown region "${regionId}" (known: ${[...(api.definitions?.region.keys() ?? [])].join(", ") || "none"})`);
  return poolFor(region).map(s => ({ id: s.id, name: s.name, freeAnchors: s.anchors.length, totalAnchors: s.totalAnchors, timesPrepared: s.preparedCount }));
}

// Resource Node actor ---------------------------------------------------------------------------------
/** The shared neutral actor all node tokens are made from. Created (or recreated) on demand. GM only. */
export async function ensureNodeActor() {
  requireGM("ensureNodeActor");
  return withLock(NODE_ACTOR_LOCK, ensureNodeActorLocked);
}

/**
 * Creating the actor is the slow part (a round trip, then a repair update), and two callers at once (two expeditions, an anchor drop beside a node drop) each used to find no actor, create
 * one, and leave two "Resource Node" actors. Creation is serialised under this lock and the actor is looked for again once it is held, so two callers get ONE actor. A LEAF lock: nothing
 * inside it takes another lock of ours (node and actor locks are held, if at all, by the callers, outside it).
 */
export const NODE_ACTOR_LOCK = "nodeActor";
async function ensureNodeActorLocked() {
  const remembered = game.settings.get(MODULE_ID, NODE_ACTOR.setting) || "";
  let actor = remembered ? game.actors.get(remembered) : null;
  if (actor && adapter.isNodeActor(actor, MODULE_ID, NODE_ACTOR.flag)) return actor;
  actor = adapter.findNodeActor(game.actors, MODULE_ID, NODE_ACTOR.flag);
  if (!actor) {
    actor = await adapter.createNodeActor(adapter.nodeActorData({ name: NODE_ACTOR.name, img: NODE_ACTOR.img, flagScope: MODULE_ID, flagKey: NODE_ACTOR.flag }));
    // Foundry/PF2e can rewrite defaults during creation: read the saved actor back and correct it.
    const repair = adapter.nodeActorRepair(actor);
    if (repair) {
      await actor.update(repair.update);
      if (adapter.nodeActorRepair(actor)) throw new Error(`ensureNodeActor: could not set the "${NODE_ACTOR.name}" actor's safe defaults (${repair.problems.join("; ")}); fix its ownership and token link by hand`);
      ui.notifications.info(`${MODULE_ID}: corrected the new "${NODE_ACTOR.name}" actor's defaults (${repair.problems.join("; ")}).`);
    }
    ui.notifications[remembered ? "warn" : "info"](remembered
      ? `${MODULE_ID}: the "${NODE_ACTOR.name}" actor was deleted, so it was created again. Node tokens placed before keep their node data.`
      : `${MODULE_ID}: created the "${NODE_ACTOR.name}" actor that node tokens are made from.`);
  }
  if (actor.id !== remembered) await game.settings.set(MODULE_ID, NODE_ACTOR.setting, actor.id);
  return actor;
}

const tokenObject = async (actor, data) => (await actor.getTokenDocument(data)).toObject();

// Placing tokens ---------------------------------------------------------------------------------------
function sceneArea(scene) {
  const d = scene.dimensions;
  return { x: d.sceneX, y: d.sceneY, width: d.sceneWidth, height: d.sceneHeight };
}

/** Drop one hidden anchor. spec: { x?, y?, region? } (default: the middle of the scene). */
export async function placeAnchor(api, scene, { x, y, region } = {}) {
  requireGM("placeAnchor");
  const doc = sceneOf(scene);
  const area = sceneArea(doc);
  const made = makeAnchorRecord({ source: "placed", region }, api.definitions);
  if (!made.ok) throw new Error(`placeAnchor: ${made.errors.join("; ")}`);
  const actor = await ensureNodeActor();
  const data = await tokenObject(actor, anchorTokenData({ x: x ?? area.x + area.width / 2, y: y ?? area.y + area.height / 2, record: made.record }));
  const [token] = await doc.createEmbeddedDocuments("Token", [data]);
  return token;
}

/** Drop `n` hidden anchors at random free grid squares. Returns the tokens made. */
export async function placeAnchors(api, n, { scene, region } = {}) {
  requireGM("placeAnchors");
  if (!Number.isInteger(n) || n < 1) throw new Error(`placeAnchors: n must be a whole number of at least 1 (got ${n})`);
  const doc = sceneOf(scene);
  const positions = randomPositions(n, { area: sceneArea(doc), gridSize: doc.grid.size, occupied: [...doc.tokens].map(t => ({ x: t.x, y: t.y })), rng });
  if (!positions.length) throw new Error("placeAnchors: the scene has no free grid squares to place anchors on");
  const made = makeAnchorRecord({ source: "placed", region }, api.definitions);
  if (!made.ok) throw new Error(`placeAnchors: ${made.errors.join("; ")}`);
  const actor = await ensureNodeActor();
  const data = await Promise.all(positions.map(p => tokenObject(actor, anchorTokenData({ ...p, record: structuredClone(made.record) }))));
  const tokens = await doc.createEmbeddedDocuments("Token", data);
  if (positions.length < n) ui.notifications.warn(`${MODULE_ID}: placed ${positions.length} of ${n} anchors (the scene ran out of free squares).`);
  return tokens;
}

/** Drop a ready-to-gather node. spec: { nodeType, tier, x?, y?, charges?, region? } */
export async function placeNode(api, scene, { nodeType: typeId, tier, x, y, charges, region } = {}) {
  requireGM("placeNode");
  const doc = sceneOf(scene);
  const area = sceneArea(doc);
  const type = api.definitions?.nodeType.get(typeId);
  const made = makeNodeRecord({ source: "placed", nodeType: typeId, tier, charges, region }, api.definitions);
  if (!made.ok) throw new Error(`placeNode: ${made.errors.join("; ")}`);
  const actor = await ensureNodeActor();
  const data = await tokenObject(actor, nodeTokenData({ x: x ?? area.x + area.width / 2, y: y ?? area.y + area.height / 2, record: made.record, nodeType: type }));
  const [token] = await doc.createEmbeddedDocuments("Token", [data]);
  return token;
}

/** The node tokens on a scene. By default only anchors; { all: true } includes active and depleted nodes. */
export function listAnchors(scene, { all = false } = {}) {
  requireGM("listAnchors");
  const doc = sceneOf(scene);
  return [...doc.tokens].map(t => ({ t, record: readRecord(t) })).filter(({ record }) => record && (all || record.state === "anchor"))
    .map(({ t, record }) => ({
      id: t.id, name: t.name, state: record.state, source: record.source, nodeType: record.nodeType ?? null, tier: record.tier ?? null,
      charges: record.charges ?? null, region: record.region ?? null, x: t.x, y: t.y, hidden: t.hidden,
      occupiedBy: record.occupiedBy ?? null, revealed: record.state === "anchor" ? null : record.revealed !== false, perceptionDC: record.perceptionDC ?? null
    }));
}

/** Delete this scene's anchors (anchor-state tokens only). Needs { confirm: true }. */
export async function clearAnchors(scene, { confirm } = {}) {
  requireGM("clearAnchors");
  const doc = sceneOf(scene);
  const ids = [...doc.tokens].filter(t => readRecord(t)?.state === "anchor").map(t => t.id);
  if (confirm !== true) throw new Error(`clearAnchors: this would delete ${ids.length} anchor token(s) from "${doc.name}". Run it again with { confirm: true } to go ahead.`);
  if (ids.length) await doc.deleteEmbeddedDocuments("Token", ids);
  return ids.length;
}

/** Let every character search the scene again (the one-attempt-per-visit rule). Returns how many attempts were cleared. */
export async function resetSearches(scene) {
  requireGM("resetSearches");
  const doc = sceneOf(scene);
  let count = 0;
  await changeSceneState(doc.id, state => { count = Object.keys(state.searches).length; return count ? { ...state, searches: {} } : undefined; });
  return count;
}

/**
 * Clear the map: delete every node token the module placed here (found or still hidden; the token's own
 * actor goes with it), free the anchors they stood on, take the nodes out of every character's known-node
 * list, and reset the scene's encounter, searches and expedition history. Never touches the shared
 * Resource Node actor, anchors, hand-made node tokens, corpse nodes or anything already in inventories.
 * Nodes that ran out of charges were already deleted; their small records (kept for the audit) are cleared here and
 * counted. Gathers still queued for a deleted node are counted too: they resolve as "invalid" later.
 * Safe to run again if it stopped part-way. Returns { removed, found, hidden, skipped, knownNodesCleared, depletedCleared, orphanedGathers }.
 */
export async function clearMap(scene) {
  requireGM("clearMap");
  const doc = sceneOf(scene);
  await assertStateWritable();         // a damaged expedition state is refused BEFORE a token is deleted (a half-done clear cannot be undone)
  const nodeActorId = game.settings.get(MODULE_ID, NODE_ACTOR.setting) || null;
  const tokens = [...doc.tokens].map(t => ({ t, record: readRecord(t) })).filter(({ record }) => record && record.state !== "anchor");
  const mine = tokens.filter(({ t, record }) => record.source === "explored" || (nodeActorId && t.actorId === nodeActorId));
  const found = mine.filter(({ record }) => record.revealed !== false).length;
  const hidden = mine.length - found;

  const depletedCleared = sceneState(doc.id).depleted.length;
  const goneIds = new Set(mine.map(({ t }) => t.id));
  let orphanedGathers = 0;
  for (const actor of game.actors) {
    orphanedGathers += listOf(actor.getFlag(MODULE_ID, QUEUE_KEYS.pendingFlag))
      .filter(a => a?.type === "gather" && a.params?.sceneId === doc.id && goneIds.has(a.params?.tokenId)).length;
  }
  if (mine.length) await doc.deleteEmbeddedDocuments("Token", mine.map(({ t }) => t.id));
  const occupied = [...doc.tokens].filter(t => readRecord(t)?.state === "anchor" && readRecord(t).occupiedBy);
  if (occupied.length) await doc.updateEmbeddedDocuments("Token", occupied.map(t => vacateUpdate(t.id)));

  let knownNodesCleared = 0;
  // Each character's list is read, changed and written under THAT character's actor lock (a search by the same character at the same moment writes the same list). One lock at a time, never nested:
  // the actor lock is outermost here, and nothing inside it takes another (this does not touch explorationState; the scene's own record is changed afterwards, outside any actor lock).
  for (const actor of game.actors) {
    await withLocks([actorKey(actor)], async () => {
      const known = listOf(actor.getFlag(MODULE_ID, "knownNodes"));
      const kept = known.filter(entry => entry.sceneId !== doc.id);
      if (kept.length !== known.length) {
        knownNodesCleared += known.length - kept.length;
        await actor.update({ [`flags.${MODULE_ID}.knownNodes`]: kept });
      }
    });
  }
  await changeSceneState(doc.id, () => null);
  return { removed: mine.length, found, hidden, skipped: tokens.length - mine.length, knownNodesCleared, depletedCleared, orphanedGathers };
}

// Odds and simulation (GM only: players are never shown odds or results) ------------------------------------------
/** The DC, the GM-side modifier per skill, the odds, the expected nodes per day, and the scenes. GM only. */
export function previewExplore(api, actor, regionId, skill) {
  requireGM("previewExplore");
  const region = api.definitions?.region.get(regionId);
  if (!region) throw new Error(`previewExplore: unknown region "${regionId}" (known: ${[...(api.definitions?.region.keys() ?? [])].join(", ") || "none"})`);
  const skills = skill ? [skill] : region.skillWhitelist;
  const perSkill = skills.map(slug => {
    if (!region.skillWhitelist.includes(slug)) return { skill: slug, modifier: null, problem: `not allowed here (allowed: ${region.skillWhitelist.join(", ")})` };
    let modifier = null;
    try { modifier = adapter.getSkillModifier(actor, slug); } catch { /* the actor lacks this skill */ }
    return modifier === null ? { skill: slug, modifier: null } : { skill: slug, modifier, ...exploreOdds(modifier, region.explorationDC) };
  });
  return {
    region: { id: region.id, name: region.name, dc: region.explorationDC, minDays: region.daysRequired, danger: region.danger ?? "moderate", encounterChance: EXPLORATION.encounterChance[region.danger ?? "moderate"] },
    perSkill,
    scenes: scenesFor(api, regionId)
  };
}

/** Simulate many expeditions (no scene, no writes) and compare observed numbers with expected. GM only. */
export function simulateExplore(api, { region: regionId, runs = 5000, degree, modifier, days = 1, forceCombat = false } = {}) {
  requireGM("simulateExplore");
  const region = api.definitions?.region.get(regionId);
  if (!region) throw new Error(`simulateExplore: unknown region "${regionId}"`);
  return simulateExpeditions({ region, runs, degree, modifier, days, forceCombat, rng });
}

/** Check a definition against the loaded ones WITHOUT loading it. Returns the problems found in it. */
export function checkDefinition(api, record) {
  requireGM("checkDefinition");
  const page = data => "```json\n" + JSON.stringify(data) + "\n```";
  const sources = DEFINITION_KINDS.flatMap(kind => [...(api.definitions?.[kind].values() ?? [])].map(d => ({ pack: "loaded", entry: d.id, text: page(d) })));
  const { errors } = loadDefinitions([...sources, { pack: "console", entry: record?.id ?? "(candidate)", text: page(record) }]);
  return errors.filter(e => e.pack === "console").map(e => `${e.field} ${e.message}`);
}

// The expedition ---------------------------------------------------------------------------------------------
/** What the review window needs to describe an explore action (GM only: the queue is resolved by a GM). */
export function describeInfo(api, actor, action) {
  const region = api.definitions?.region.get(action.params?.region);
  if (!region) return { region: null };
  let modifier = null;
  try { modifier = adapter.getSkillModifier(actor, action.params.skill); } catch { /* the actor lacks this skill */ }
  const odds = modifier === null ? null : exploreOdds(modifier, region.explorationDC);
  const pool = poolFor(region);
  return {
    region, skill: action.params.skill, modifier, odds, scenes: pool.length,
    freeAnchors: pool.reduce((n, s) => n + s.anchors.length, 0), totalAnchors: pool.reduce((n, s) => n + s.totalAnchors, 0)
  };
}

/**
 * Roll the checks and plan the expedition. Writes nothing. One hidden check per day, one encounter roll for the
 * whole trip. Throws ExploreRefused when the request can never succeed (region gone, skill not allowed); any other
 * Error leaves the action queued for a Retry.
 * @param {{ degree?: string|string[] }} options  degree: TEST OVERRIDE for the checks (one for every day, or one per day)
 */
export async function planRun(api, actor, action, { degree } = {}) {
  const region = api.definitions?.region.get(action.params?.region);
  if (!region) throw new ExploreRefused(`region "${action.params?.region}" no longer exists`);
  const picked = pickSkill(region.skillWhitelist, action.params.skill, `"${region.name}"`, "exploration");
  if (!picked.ok) throw new ExploreRefused(picked.error);
  const days = action.daysReserved;

  const rolls = [];
  if (degree !== undefined) {
    const forced = Array.isArray(degree) ? degree : Array(days).fill(degree);
    if (forced.length < days) throw new Error(`${forced.length} forced degree(s) given for ${days} day(s)`);
    for (const d of forced.slice(0, days)) {
      const normalized = adapter.normalizeDegree(d);
      if (!normalized) throw new Error(`unknown degree "${d}"`);
      rolls.push({ degree: normalized, natural: null, total: null });
    }
  } else {
    for (let day = 0; day < days; day++) {
      const roll = await adapter.rollSkillCheck(actor, picked.skill, region.explorationDC, { createMessage: false });
      rolls.push({ degree: roll.degree, natural: roll.natural, total: roll.total });
    }
  }

  const encounter = rollEncounter({ danger: region.danger ?? "moderate", forceCombat: action.params.forceCombat === true, rng });
  const result = planExpedition({ region, registry: api.definitions, degrees: rolls.map(r => r.degree), scenes: poolFor(region), rng });
  if (!result.ok) throw new Error(result.errors.join("; "));
  return { region, skill: picked.skill, rolls, encounter, plan: result.plan, days };
}

/**
 * Write the plan to the scene: the hidden node tokens (new tokens at the anchors' positions), the anchors marked
 * occupied, then the scene's GM-only state. Returns an async undo() that puts everything back; a failure part-way
 * undoes the earlier writes before the error propagates.
 */
export async function applyPlan(api, actor, run) {
  const scene = sceneOf(run.plan.scene.id);
  for (const act of run.plan.activations) {
    const anchor = scene.tokens.get(act.anchorId);
    if (readRecord(anchor)?.state !== "anchor" || readRecord(anchor)?.occupiedBy) throw new Error(`anchor "${act.anchorId}" on ${scene.name} is no longer free; try again`);
  }
  const nodeActor = await ensureNodeActor();
  const undos = [];
  try {
    let created = [];
    if (run.plan.activations.length) {
      const data = await Promise.all(run.plan.activations.map(act =>
        tokenObject(nodeActor, nodeTokenData({ x: act.x, y: act.y, record: act.record, nodeType: api.definitions.nodeType.get(act.nodeType), hidden: true }))));
      created = await scene.createEmbeddedDocuments("Token", data);
      undos.push({ what: "the new node tokens", run: () => scene.deleteEmbeddedDocuments("Token", created.map(t => t.id)) });
      const occupy = run.plan.activations.map((act, i) => occupyUpdate(act.anchorId, created[i].id));
      await scene.updateEmbeddedDocuments("Token", occupy);
      undos.push({ what: "the occupied anchors", run: () => scene.updateEmbeddedDocuments("Token", run.plan.activations.map(act => vacateUpdate(act.anchorId))) });
    }
    const entry = { at: Date.now(), actorName: actor.name, region: run.region.id, days: run.days, placed: run.plan.activations.length, encounter: run.encounter.encounter };
    // Only the keys this expedition changes are written, and only those are put back: `encounter`, and its own row in `prepared` (plus the oldest row its append pushed out of the
    // capped list). `searches`, `revealed` and `depleted` are never touched, so a search or a reveal that lands while the expedition runs survives its undo.
    let before = null;
    await changeSceneState(scene.id, (state, had) => {
      const combined = [...state.prepared, entry];
      const prepared = combined.slice(-EXPLORATION.preparedLogMax);
      before = { existed: had, encounter: state.encounter, pushedOut: combined.slice(0, combined.length - prepared.length) };
      return { ...state, encounter: { active: run.encounter.encounter, forced: run.encounter.forced, at: entry.at, by: actor.name }, prepared };
    });
    undos.push({
      what: "the scene's expedition state",
      run: () => changeSceneState(scene.id, state => {
        const ours = row => row.at === entry.at && row.actorName === entry.actorName && row.region === entry.region;
        const next = {
          ...state,
          encounter: state.encounter?.at === entry.at ? before.encounter : state.encounter,       // a later expedition's encounter is not ours to take back
          prepared: [...before.pushedOut, ...state.prepared.filter(row => !ours(row))]
        };
        return !before.existed && isEmptyState(next) ? null : next;
      })
    });
  } catch (error) {
    await undoAll(undos, "Check the scene by hand (api.clearMap clears what an expedition placed).").catch(rollbackError => { throw new Error(`${error.message}. ${rollbackError.message}`); });
    throw error;
  }
  return () => undoAll(undos, "Check the scene by hand (api.clearMap clears what an expedition placed).");
}

/** Tell the GMs what happened. Players are told nothing here: their result stays with the GM. */
export async function postExploreChat(api, actor, run) {
  const scene = sceneOf(run.plan.scene.id);
  const nodes = run.plan.activations.map(a => ({ name: api.definitions.nodeType.get(a.nodeType).name, nodeType: a.nodeType, tier: a.tier, perceptionDC: a.perceptionDC }));
  const searchedBy = Object.keys(sceneState(scene.id).searches).map(id => game.actors.get(id)?.name ?? id);
  const summary = formatGmSummary({ actorName: actor.name, regionName: run.region.name, plan: run.plan, skillName: adapter.skillLabel(run.skill), dc: run.region.explorationDC, rolls: run.rolls, encounter: run.encounter, nodes, searchedBy });
  gmLog.record({
    kind: "explore", actorId: actor.id, actorName: actor.name, text: gmLog.plainText(summary),
    detail: { region: run.region.name, scene: scene.name, dc: run.region.explorationDC, rolls: run.rolls, encounter: run.encounter, nodes }
  });
  // A local notice on the resolving GM's own screen (no chat message, so nothing reaches the players' clients).
  globalThis.ui?.notifications?.info?.(`${MODULE_ID}: ${actor.name}'s expedition was prepared on "${scene.name}". Details: api.gm.log().`);
}

// Searching ---------------------------------------------------------------------------------------------------
let socket = null;
/** Set by socket.js once the module has registered with socketlib. */
export function setSocket(s) { socket = s; }

const ownerUserIds = actor => [...game.users].filter(u => !u.isGM && actor.testUserPermission(u, "OWNER")).map(u => u.id);

/**
 * Run a search on the GM client: roll the character's Perception HERE (so a player cannot report a better total),
 * compare it to the Perception DCs of the scene's hidden nodes, reveal what it beats, and tell the player only what
 * was spotted. One attempt per character per scene visit; the attempt is used up even if nothing was there.
 * @returns {{ message: string, spotted: string[] }}
 */
export async function runSearch({ actorId, sceneId, userId }) {
  requireGM("runSearch");
  const actor = game.actors.get(actorId);
  const scene = game.scenes.get(sceneId);
  const user = game.users.get(userId);
  const generic = { message: SEARCH_TEXT, spotted: [] };
  if (!actor || !scene || !user) return generic;
  if (!user.isGM && !actor.testUserPermission(user, "OWNER")) return { message: "You can only search with a character you own.", spotted: [] };
  if (![...scene.tokens].some(t => t.actorId === actor.id)) return generic; // not on this scene: nothing happens, nothing is used up

  // The attempt is claimed first (a crash cannot give a free retry), and the check and the claim are ONE step under the lock: two searches by one character at once make one attempt.
  let alreadySearched = false;
  try {
    await changeSceneState(scene.id, state => {
      if (state.searches[actor.id]) { alreadySearched = true; return undefined; }
      return { ...state, searches: { ...state.searches, [actor.id]: Date.now() } };
    });
  } catch (error) {
    // A damaged expedition state: nothing was rolled or used up. A player gets a plain refusal (no word about why); a GM gets the real one.
    if (error instanceof ExplorationStateDamaged && !user.isGM) throw refusal(SEARCH_OFF_TEXT);
    throw error;
  }
  if (alreadySearched) return { message: SEARCHED_ALREADY_TEXT, spotted: [] };

  const { total, natural } = await adapter.rollPerception(actor, { createMessage: false });
  const hiddenNodes = [...scene.tokens].map(t => ({ t, record: readRecord(t) }))
    .filter(({ record }) => record && record.state !== "anchor" && record.revealed === false)
    .map(({ t, record }) => ({ id: t.id, dc: record.perceptionDC, token: t, record }));
  const spottedNodes = hiddenNodes.filter(n => spottedIds(total, hiddenNodes).includes(n.id));

  if (spottedNodes.length) {
    const now = Date.now();
    const entries = spottedNodes.map(n => ({ sceneId: scene.id, tokenId: n.id, name: n.token.name, nodeType: n.record.nodeType, tier: n.record.tier, at: now }));
    const revealedRows = entries.map(e => ({ tokenId: e.tokenId, name: e.name, nodeType: e.nodeType, by: actor.name, at: now }));
    // The character's knownNodes list is read, changed and written under the ACTOR's lock (two searches by one character on two scenes at once used to drop an entry). Lock order: the actor lock first,
    // then the explorationState leaf lock inside it (changeSceneState); the actor lock is never taken inside that one.
    await withLocks([actorKey(actor)], async () => {
      const known = listOf(actor.getFlag(MODULE_ID, "knownNodes"));
      await changeSceneState(scene.id, state => ({ ...state, revealed: [...state.revealed, ...revealedRows] }));
      try {
        await actor.update({ [`flags.${MODULE_ID}.knownNodes`]: [...known, ...entries] });
        await scene.updateEmbeddedDocuments("Token", spottedNodes.map(n => revealUpdate(n.id, actor.name)));
      } catch (error) {
        await actor.update({ [`flags.${MODULE_ID}.knownNodes`]: known }).catch(() => {});
        // take back only the rows this search added (the search's own claim stays: the attempt was used)
        await changeSceneState(scene.id, state => ({ ...state, revealed: state.revealed.filter(r => !(r.at === now && revealedRows.some(own => own.tokenId === r.tokenId))) })).catch(() => {});
        throw error;
      }
    });
    await noteNodesFound(globalThis.game?.modules?.get?.(MODULE_ID)?.api?.definitions, actor, spottedNodes.map(n => ({ nodeType: n.record.nodeType, region: n.record.region })));   // best-effort
  }

  const names = spottedNodes.map(n => n.token.name);
  const message = searchMessage(names);
  try {
    const owners = ownerUserIds(actor);
    if (owners.length) await ChatMessage.create({ whisper: owners, speaker: ChatMessage.getSpeaker({ actor }), content: `<p>${esc(message)}</p>` });
    gmLog.record({
      kind: "search", actorId: actor.id, actorName: actor.name,
      text: `${actor.name} searched ${scene.name}: Perception total ${total}${natural === null ? "" : ` (natural ${natural})`}. Found ${names.length} of ${hiddenNodes.length} hidden node(s)${spottedNodes.length ? `: ${spottedNodes.map(n => `${n.token.name} (DC ${n.dc})`).join(", ")}` : ""}.`,
      detail: { scene: scene.name, total, natural, hidden: hiddenNodes.length, spotted: spottedNodes.map(n => ({ name: n.token.name, dc: n.dc })) }
    });
  } catch (error) {
    console.error(`${MODULE_ID} | the search was resolved, but the chat message failed`, error);
  }
  return { message, spotted: names };
}

/** The player's button: ask the GM client to search the area the character is standing in. */
export async function searchArea(actor) {
  const sceneId = globalThis.canvas?.scene?.id;
  if (!sceneId) throw new Error("searchArea: open the scene you are on first");
  if (game.user.isGM) return runSearch({ actorId: actor.id, sceneId, userId: game.user.id });
  if (!actor.isOwner) throw new Error("You can only search with a character you own.");
  if (!socket) throw new Error("searchArea: the module's socket is not registered (api.socketStatus() shows what is missing; if the manifest was just updated, the Foundry server must be fully restarted)");
  let result;
  try {
    result = await socket.executeAsGM("search", { actorId: actor.id, sceneId, userId: game.user.id });
  } catch (error) {
    console.error(`${MODULE_ID} | search relay failed`, error);
    throw new Error("The GM isn't available to run your search right now.");
  }
  return unwrap(result);   // a refusal or an unexpected failure on the GM side arrives as data (queue/relay.js)
}
