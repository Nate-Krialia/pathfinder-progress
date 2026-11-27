/**
 * "Things you've spotted" for the Hub's Explore tab (api.explore.spotted). Owner or GM only.
 *
 * It reads ONE actor flag, `knownNodes` (what a search of the character revealed), and gives back only what the tab may show:
 * the token id and scene id (the gather button of a later slice needs them), the node's name and its node type's NAME. Never the tier, a DC, a charge count,
 * or anything from the node's own record. A node whose token no longer exists (it ran out and its token was deleted, or Clear map removed it) is skipped.
 *
 * "Does it still exist" is asked by id only, `scene.tokens.get(tokenId)`: the code never lists or iterates a scene's tokens and never reads a token's flags (the
 * hidden nodes' records live there). If the scene cannot be read on this client, nothing can be said about the token and the node is kept: it is a node
 * the character already spotted, and a later slice's GM-relayed view settles the rest.
 */
import { MODULE_ID } from "../config.js";

/**
 * @param {Actor} actor
 * @param {{ definitions?: object }} [options]  the module's definitions (for the node type's name)
 * @returns {Array<{ id: string, name: string, sceneId: string, nodeTypeName: string|null }>}
 */
export function spottedFor(actor, { definitions } = {}) {
  if (!game.user?.isGM && !actor?.isOwner) throw new Error("You can only read the spotted nodes of a character you own.");
  const raw = actor.getFlag(MODULE_ID, "knownNodes");
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) {
    console.warn(`${MODULE_ID} | ${actor.name}'s list of spotted nodes is not a list; it is shown as empty and left as it is`);
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const entry of raw ?? []) {
    if (!entry || typeof entry.tokenId !== "string" || typeof entry.sceneId !== "string" || typeof entry.name !== "string") continue;
    const key = `${entry.sceneId}/${entry.tokenId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const scene = game.scenes?.get?.(entry.sceneId);
    if (scene && !scene.tokens?.get?.(entry.tokenId)) continue;          // the node is gone (depleted or cleared)
    const type = typeof entry.nodeType === "string" ? definitions?.nodeType?.get?.(entry.nodeType) : null;
    out.push({ id: entry.tokenId, name: entry.name, sceneId: entry.sceneId, nodeTypeName: type?.name ?? null });
  }
  return out;
}
