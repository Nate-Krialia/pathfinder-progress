/**
 * A stand-in for socketlib in the small queue harnesses (the ones that build their own `game`): a PLAYER's relayed submit (research, explore) runs the GM-side handler as the GM client, with the sender
 * socketlib would report, and a refusal comes back as data (queue/relay.js) so `unwrap` rethrows it with its plain text. The full-world tests (fake-world.js) have their own.
 */
export function relayAsPlayer(queue, work, { userId = "u-player", name = "Player" } = {}) {
  const g = globalThis.game;
  g.user.id = userId;
  const have = g.users ?? (g.users = Object.assign([], { get: id => g.users.find(u => u.id === id) }));
  if (!have.get(userId)) have.push({ id: userId, name, isGM: false });
  work.setSocket({
    async executeAsGM(handlerName, payload) {
      if (handlerName !== "queueSubmit") throw new Error(`the test relay only knows queueSubmit (got ${handlerName})`);
      for (const actor of g.actors) if (!actor.testUserPermission) actor.testUserPermission = () => actor.isOwner !== false;
      const sender = g.actors.get?.(payload.actorId)?.owners?.[0] ?? userId;          // a harness that says who owns a character: that owner sends it
      const wasGM = g.user.isGM; g.user.isGM = true;
      try {
        return await queue.runSubmit({ ...payload, userId: sender }, { socketdata: { userId: sender } }).catch(error => ({ __relay: "refused", message: error.message }));
      } finally { g.user.isGM = wasGM; }
    }
  });
}
export const noRelay = work => work.setSocket(null);
