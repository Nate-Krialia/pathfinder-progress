/**
 * A tiny keyed lock for the GM client: calls with the same key run one after another, in the order they arrived.
 * This is what stops two players' gathers taking the same last charge, and a craft being cancelled while it resolves.
 * The GM client is the only place these writes happen, so an in-memory lock is enough.
 *
 * Not re-entrant: never take a key you already hold. Lock order is always node first, then actor, then commission, then the station locks, then the leaf locks (explorationState, commissionList, tagCrafted, auditLedger, tagBackup, discoveryTracks ...).
 * The expedition submit, the research submit, a search's knownNodes write and clearMap's knownNodes writes (one character at a time) take the actor lock; explorationState is a leaf lock taken INSIDE it, never the other way round (docs/08).
 */
const tails = new Map();

export function withLock(key, fn) {
  const previous = tails.get(key) ?? Promise.resolve();
  const run = previous.then(fn);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
  return run;
}

/** Take several keys, in the order given (outermost first), then run fn. */
export function withLocks(keys, fn) {
  return keys.reduceRight((inner, key) => () => withLock(key, inner), fn)();
}

export const actorKey = actor => `actor:${actor.id}`;
export const nodeKey = params => `node:${params.sceneId}/${params.tokenId}`;
