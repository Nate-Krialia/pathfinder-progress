/**
 * Queueing a research check, on the GM client (Research hardening, finding 1).
 *
 * A player's `api.queue.submit(actor, "research", ...)` (the Hub's "Queue checks") is relayed here (queue/work.js, the `queueSubmit` socket handler), so the queue write runs on ONE client under the
 * actor's lock ("actor:<id>"), the same lock the GM's resolve, cancel and reject take. Before this it ran on the player's client with no lock and could lose a write to the GM's resolve of the
 * same character. The sender comes from the socket (senderOf), never the payload. Every refusal keeps the words it always had.
 *
 * Lock order: the actor lock only; nothing else is taken inside it.
 */
import { MODULE_ID, RESEARCH_KEYS as K } from "../config.js";
import * as downtime from "../downtime/store.js";
import { studyProjects } from "../discovery/store.js";
import { HANDLERS } from "../queue/handlers.js";
import { actorKey, withLocks } from "../queue/lock.js";
import { appendAction, flagKey } from "../queue/common.js";
import { planSubmit } from "../queue/reservation.js";
import { refusal } from "../queue/relay.js";
import { rawList } from "./store.js";

export function submitResearch(actor, user, params, days) {
  return withLocks([actorKey(actor)], async () => {
    // The downtime gate. Players never bypass it; a GM submitting on someone's behalf does, and the ledger says so.
    if (days > 0) {
      const reason = downtime.gateReason(actor);
      if (reason) {
        if (!user.isGM) throw refusal(reason);
        await downtime.noteOverride(actor, "queued a research action");
      }
    }
    const checked = HANDLERS.research.validateSubmit({ projects: [...rawList(actor, K.projectsFlag), ...studyProjects(actor)], params, days });
    if (!checked.ok) throw refusal(`submit: ${checked.errors.join("; ")}`);
    const reserved = planSubmit(actor.getFlag(MODULE_ID, K.daysFlag), days);
    if (!reserved.ok) throw refusal(`submit: ${reserved.error}`);
    const action = { id: foundry.utils.randomID(), type: "research", params: checked.params, daysReserved: days, submittedAt: Date.now() };
    // ONE update: the reservation and the counter move together.
    await appendAction(actor, action, { [flagKey(K.daysFlag)]: reserved.counter });
    return action;
  });
}
