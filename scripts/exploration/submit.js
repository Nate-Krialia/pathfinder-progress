/**
 * Queueing an expedition, on the GM client (finding 1 of the Explore hardening).
 *
 * A player's `api.queue.submit(actor, "explore", ...)` is relayed here (queue/work.js, the `queueSubmit` socket handler), so the queue write runs on ONE client under the actor's lock ("actor:<id>"),
 * the same lock the GM's resolve, cancel and reject take. Before this it ran on the player's client with no lock and could lose a write to the GM's resolve of the same character.
 *
 * Every refusal keeps the words it always had. A player can only explore a region that is in play for them (a scene tag of theirs, the rule that decides which regions their client holds, playerDefs.js
 * `gatherFacts`), and is never told anything about the scene pool or its anchors: only a GM's own submit is checked against the tagged scenes.
 *
 * Lock order: the actor lock only (the outermost lock this takes); nothing else is taken inside it.
 */
import { MODULE_ID, RESEARCH_KEYS as K } from "../config.js";
import * as downtime from "../downtime/store.js";
import { gatherFacts } from "../data/playerDefs.js";
import { HANDLERS } from "../queue/handlers.js";
import { actorKey, withLocks } from "../queue/lock.js";
import { appendAction, flagKey } from "../queue/common.js";
import { planSubmit } from "../queue/reservation.js";
import { refusal } from "../queue/relay.js";
import { poolFor } from "./store.js";

/** The region this sender may explore from, or null. A GM may use any region; a player only one tagged on a scene one of their characters is on or that they are viewing. */
function regionFor(api, user, params) {
  const region = api.definitions?.region.get(params?.region);
  if (!region) return null;
  if (user.isGM) return region;
  return gatherFacts(user).sceneTags.includes(region.sceneTag) ? region : null;
}

export function submitExplore(api, actor, user, params, days) {
  return withLocks([actorKey(actor)], async () => {
    // The downtime gate. Players never bypass it; a GM submitting on someone's behalf does, and the ledger says so.
    if (days > 0) {
      const reason = downtime.gateReason(actor);
      if (reason) {
        if (!user.isGM) throw refusal(reason);
        await downtime.noteOverride(actor, "queued a explore action");
      }
    }
    const region = regionFor(api, user, params);
    if (!region && !user.isGM) throw refusal(`submit: there is no region "${params?.region ?? params?.regionId}" you can explore from where your characters are (a region has to be tagged on a scene one of them is on, or that you are viewing)`);
    const scenes = user.isGM && region ? poolFor(region) : null;
    const checked = HANDLERS.explore.validateSubmit({ params, days, region, scenes });
    if (!checked.ok) throw refusal(`submit: ${checked.errors.join("; ")}`);
    const reserved = planSubmit(actor.getFlag(MODULE_ID, K.daysFlag), days);
    if (!reserved.ok) throw refusal(`submit: ${reserved.error}`);
    const action = { id: foundry.utils.randomID(), type: "explore", params: checked.params, daysReserved: days, submittedAt: Date.now() };
    // ONE update: the reservation and the counter move together.
    await appendAction(actor, action, { [flagKey(K.daysFlag)]: reserved.counter });
    return action;
  });
}
