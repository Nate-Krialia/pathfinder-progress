/**
 * The Explore tab's view-model (slice 1). Pure. Region cards, the skill and the days of an expedition, what is queued, the search, and what was spotted.
 *
 * Nothing here knows a DC, the odds, a charge count, a tier, or how many nodes exist or remain: the facts it is given never carry them (the region is the player's copy, with no
 * spawn table and no exploration DC; a spotted node is a name). A scene is only "is one open, and does this character have a token on it".
 *
 * facts.explore: {
 *   regions: [{ id, name, danger|null, daysRequired, skills: [{ skill, label, modifier|null }] }]     the regions this player holds (a scene tag of theirs, as built today)
 *   queued:  [{ actionId, regionId, regionName, days, skill }]                                        this character's queued expeditions
 *   spotted: [{ id, name }]                                                                           api.explore.spotted: names only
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

export function exploreTab(facts, state) {
  const { regions, queued, spotted, scene } = facts.explore;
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
    spotted: { heading: S.spottedHeading, items: spotted.map(n => ({ key: `spotted:${n.id}`, name: safeText(n.name, "A place you spotted") })), empty: spotted.length === 0 ? S.spottedNone : null, emptyLine: spotted.length === 0 ? S.spottedNoneLine : null }
  };

  const queuedRows = queued.map(q => ({ actionId: q.actionId, text: S.exploreQueuedRow(q.regionName, q.days), cancel: S.cancelQueued }));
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
