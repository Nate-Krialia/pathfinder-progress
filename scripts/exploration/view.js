/**
 * The player's view of the nodes a character has spotted (Explore slice 2, "Gather from the Hub"), built on the GM client.
 *
 * A player's client cannot read a node token's record (it holds the tier, the charges, the Perception DC), so the Hub asks the GM client through the relayed `exploreView` handler. The sender is
 * the socket's own (senderOf), never the payload; only the character's owner (or the GM) is answered. Read-only: nothing is written and no lock is taken.
 *
 * What comes back, per spotted node whose token still exists: { id (the token id), sceneId, skills (the skill ids the node type allows), available (can a gather be queued on it right now) }. Never a
 * name, a node type, a tier, a DC, odds, a charge count or a reason: `available: false` is the one neutral "not available right now" for a node with no free charge, a node the character is not standing
 * beside, a node whose record cannot be read, and for every node while the saved expedition state is damaged. (The names the player already has from api.explore.spotted.)
 */
import { MODULE_ID } from "../config.js";
import { normalizeNode } from "../gathering/node.js";
import { reserveProblem } from "../gathering/reserve.js";
import { assertOwner, senderOf } from "../queue/common.js";
import { refusal } from "../queue/relay.js";
import { boundDefinitions } from "../queue/work.js";
import { explorationStateUsable } from "./store.js";

/** On the GM client (also the socket handler). `context` is socketlib's `this`, if any. */
export async function runExploreView(payload, context) {
  if (!game.user.isGM) throw new Error("exploreView: GM only");
  const user = senderOf(payload, context);
  const actor = game.actors.get(payload?.actorId);
  if (!actor) throw refusal(`view: no character with id "${payload?.actorId}"`);
  assertOwner(actor, user, "view");
  const usable = await explorationStateUsable();
  const raw = actor.getFlag(MODULE_ID, "knownNodes");
  const definitions = boundDefinitions();
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry.tokenId !== "string" || typeof entry.sceneId !== "string") continue;
    const key = `${entry.sceneId}/${entry.tokenId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const scene = game.scenes.get(entry.sceneId);
    const token = scene?.tokens.get(entry.tokenId);
    if (!token) continue;                                                          // the node is gone (depleted or cleared)
    const record = token.getFlag(MODULE_ID, "node");
    const described = record && definitions ? normalizeNode({ record, token: { uuid: token.uuid, name: token.name }, registry: definitions }) : { ok: false };
    const here = [...scene.tokens].some(t => t.actorId === actor.id);
    const available = usable && described.ok && here && reserveProblem(record, token.name) === null;
    out.push({ id: token.id, sceneId: scene.id, skills: described.ok ? [...described.node.skills] : [], available });
  }
  return out;
}
