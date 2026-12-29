/**
 * The Explore tab's view-model (slice 1). Pure. Region cards, the skill and the days of an expedition, what is queued, the search, and what was spotted.
 *
 * Nothing here knows a DC, the odds, a charge count, a tier, or how many nodes exist or remain: the facts it is given never carry them (the region is the player's copy, with no
 * spawn table and no exploration DC; a spotted node is a name). A scene is only "is one open, and does this character have a token on it".
 *
 * facts.explore: {
 *   regions: [{ id, name, danger|null, daysRequired, skills: [{ skill, label, modifier|null }] }]     the regions this player holds (a scene tag of theirs, as built today)
 *   queued:  [{ actionId, regionId, regionName, days, skill }]                                        this character's queued expeditions
 *   spotted: [{ id, name, sceneId }]                                                                  api.explore.spotted: names and ids only
 *   queuedGathers: [{ actionId, tokenId, nodeName }]                                                  this character's queued gathers (a gather costs no days)
 *   nodes:   { state: "none" | "loading" | "ready" | "error", byId: { [tokenId]: { available, skills: [{ skill, label, modifier|null }] } } }   what the GM client said (api.explore.view)
 *   scene:   { open, hasToken: true | false | null }                                                  the scene being viewed; null = cannot tell (the server then decides)
 * }
 * state: regionId, exploreSkill, exploreDays (null = the region's minimum)
 */
import { EXPLORATION } from "../config.js";
import { S } from "./strings.js";
import { downtimeGate, safeText, signed } from "./common.js";

const MAX_DAYS = EXPLORATION.maxDays;
const clamp = (n, low, high) => Math.min(Math.max(n, low), Math.max(low, high));

/** The region on screen: the chosen one, or the only one when there is exactly one. */
export function selectedRegionId(facts, state) {
  const ids = facts.explore.regions.map(r => r.id);
  if (state.regionId && ids.includes(state.regionId)) return state.regionId;
  return ids.length === 1 ? ids[0] : null;
}

/** The days on screen: at least the region's days, at most 10 and no more than the free days (when fewer are free than the minimum, the minimum stays and Queue says why). */
export function exploreDays(region, state, freeDays) {
  const high = Math.min(MAX_DAYS, freeDays);
  return clamp(Number.isInteger(state.exploreDays) ? state.exploreDays : region.daysRequired, region.daysRequired, high);
}

/** Choose a region: a different one starts with its own skill and its minimum days. */
export const selectRegion = (state, regionId) => (state.regionId === regionId ? state : { ...state, regionId, exploreSkill: null, exploreDays: null });
export const setExploreSkill = (state, skill) => ({ ...state, exploreSkill: skill });
export const stepExploreDays = (state, delta, region, freeDays) => ({ ...state, exploreDays: exploreDays(region, { exploreDays: exploreDays(region, state, freeDays) + delta }, freeDays) });

/**
 * What a spotted node offers: nothing yet (the GM client has not been asked), a wait, "Queued", one button per skill the node takes (each with the character's own modifier), or the one neutral line.
 * Which reason a node is unavailable for (no free charge, not beside it, gone, a damaged state, a GM that is not there) is never known here, so none is ever shown.
 */
function gatherOf(node, queuedGathers, nodes) {
  if (queuedGathers.some(q => q.tokenId === node.id)) return { kind: "queued", note: S.gatherQueuedBadge, skills: [] };
  if (nodes.state === "none") return { kind: "none", note: null, skills: [] };
  if (nodes.state === "loading") return { kind: "loading", note: S.gatherChecking, skills: [] };
  const view = nodes.state === "ready" ? nodes.byId[node.id] : null;
  if (!view?.available || !view.skills.length) return { kind: "unavailable", note: S.gatherNotAvailable, skills: [] };
  return { kind: "ready", note: null, skills: view.skills.map(k => ({ skill: k.skill, label: k.label, modifierText: k.modifier === null || k.modifier === undefined ? null : S.modifierText(signed(k.modifier)) })) };
}

/** What api.queue.submit needs for a Gather button, or null while there is nothing to gather (also: which node and skill came from the screen is checked against what the model offers). */
export function gatherRequest(facts, state, nodeId, skill) {
  const node = facts.explore.spotted.find(n => n.id === nodeId);
  const item = exploreTab(facts, state).list.spotted.items.find(i => i.id === nodeId);
  if (!node || item?.gather.kind !== "ready" || !item.gather.skills.some(k => k.skill === skill)) return null;
  return { sceneId: node.sceneId, tokenId: node.id, skill, name: node.name };
}

/**
 * What the Hub says when a gather is refused. Only two texts ever reach the screen as they are: the GM not being connected, and the module's own "something went wrong" line. Every other refusal
 * (a depleted node, every charge claimed, not found, no token, a skill the node does not take) could tell the player how many charges a node has left, so all of them become the one neutral line.
 */
export function gatherFailure(message) {
  const text = String(message ?? "");
  if (/The GM isn't connected right now, so this can't be done yet\./.test(text)) return "The GM isn't connected right now, so this can't be done yet.";
  if (/^(Error: )?Something went wrong; tell the GM\.$/.test(text)) return "Something went wrong; tell the GM.";
  return S.gatherNotAvailable;
}

export function exploreTab(facts, state) {
  const { regions, queued, queuedGathers, spotted, nodes, scene } = facts.explore;
  const gate = downtimeGate(facts.downtime);
  const selectedId = selectedRegionId(facts, state);
  const queuedRegions = new Set(queued.map(q => q.regionId));
  const cards = regions.map(r => ({
    key: `region:${r.id}`, id: r.id, name: r.name, pill: r.danger && S.dangerPill[r.danger] ? S.dangerPill[r.danger] : null,
    minDays: S.exploreMinDays(r.daysRequired), queued: queuedRegions.has(r.id) ? S.queuedBadge : "", selected: r.id === selectedId
  }));
  const loading = facts.definitions === "loading" && regions.length === 0;
  const list = {
    heading: S.exploreHeading, cards,
    empty: regions.length === 0 ? (loading ? S.exploreLoading : S.exploreNone) : null,
    emptyLine: regions.length === 0 && !loading ? S.exploreNoneLine : null,
    spotted: { heading: S.spottedHeading, items: spotted.map(n => ({ key: `spotted:${n.id}`, id: n.id, name: safeText(n.name, "A place you spotted"), gather: gatherOf(n, queuedGathers, nodes) })), empty: spotted.length === 0 ? S.spottedNone : null, emptyLine: spotted.length === 0 ? S.spottedNoneLine : null }
  };

  const queuedRows = [
    ...queued.map(q => ({ actionId: q.actionId, text: S.exploreQueuedRow(q.regionName, q.days), cancel: S.cancelQueued })),
    ...queuedGathers.map(q => ({ actionId: q.actionId, text: S.gatherQueuedRow(safeText(q.nodeName, "a place you spotted")), cancel: S.cancelQueued }))
  ];
  const searchReason = !scene.open ? S.searchNoScene : scene.hasToken === false ? S.searchNoToken(facts.actor?.name ?? "This character") : null;
  const search = { heading: S.searchHeading, note: S.searchNote, button: { text: S.searchButton, disabled: searchReason !== null, reason: searchReason } };

  const region = regions.find(r => r.id === selectedId) ?? null;
  if (!region) return { list, detail: { kind: "empty", text: regions.length ? S.pickRegion : (loading ? S.exploreLoading : S.exploreNone) }, queued: queuedRows, search };

  const free = facts.days.free;
  const n = exploreDays(region, state, free);
  const skills = region.skills.map(s => ({ skill: s.skill, label: s.label, modifierText: s.modifier === null || s.modifier === undefined ? null : S.modifierText(signed(s.modifier)) }));
  const chosen = skills.some(s => s.skill === state.exploreSkill) ? state.exploreSkill : (skills.length === 1 ? skills[0].skill : null);
  let reason = null;
  if (!gate.open) reason = gate.reason;
  else if (!chosen) reason = S.reasonNoSkill;
  else if (free < n) reason = S.reasonNoDays(n, free);
  return {
    list,
    detail: {
      kind: "region", id: region.id, name: region.name, pill: list.cards.find(c => c.id === region.id)?.pill ?? null, minDays: S.exploreMinDays(region.daysRequired),
      skills: { label: S.rollWith, options: skills.map(s => ({ ...s, selected: s.skill === chosen })) },
      days: { label: S.daysLabel2, value: n, text: S.exploreDaysText(n), down: { text: S.daysDown, disabled: n <= region.daysRequired }, up: { text: S.daysUp, disabled: n >= Math.min(MAX_DAYS, free) }, note: S.exploreDaysNote },
      queue: { text: S.exploreQueue(n), disabled: reason !== null, reason, days: n, skill: chosen }
    },
    queued: queuedRows, search
  };
}

/** What api.queue.submit needs for the Queue button, or null while it is off. forceCombat is never set from the Hub. */
export function exploreRequest(facts, state) {
  const tab = exploreTab(facts, state);
  if (tab.detail.kind !== "region" || tab.detail.queue.disabled) return null;
  return { region: tab.detail.id, skill: tab.detail.queue.skill, days: tab.detail.queue.days, name: tab.detail.name };
}
