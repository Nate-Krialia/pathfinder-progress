---
paths:
  - "scripts/**/*.js"
---
# Saving data

These rules cover everything the module writes: world settings, actor and token flags, items. The reasons are in `docs/08-foundry-integration.md` ("Lock order" and "A damaged GM setting").

## Locks (`scripts/queue/lock.js`)

1. **The whole save goes inside the lock.** Read the value, change it and save it inside one `withLock` or `withLocks` call. A value read before the lock may already be old.
2. **One setting, one lock.** Every function that writes a setting uses that setting's own lock. An actor's lock does not protect a world setting, because other actors' actions write it too.
3. **Take locks in this order, never backwards:** node, actor, commission, station, station list, then the leaf locks (`explorationState`, `tagLedger`, `tagCaps`, `tagCrafted`, `auditLedger` and the like). Never take one leaf lock inside another. The one exception is `editorStore`, which may hold `discoveryTracks`.
4. **Never take a lock you already hold.** The call would wait for itself forever. If a caller already holds the lock, give it a version of the function without the lock (as `startProjectIn` does).
5. **Test it with two saves at once** and a delayed save, and check that both changes survive.

## Who saves

6. **A player's action is saved by the GM client.** Relay it, take the user from `senderOf`, and run it under the actor's lock. Copy `scripts/exploration/submit.js`. Two old exceptions remain, the commission step submit and automatic skill XP: do not copy them.

## What gets saved

7. **No raw dots in a key of a world setting.** Foundry reads `a.b` as nesting and damages the data. Encode the dot (as `scripts/tags/ledger.js` does) or refuse the name. The fake Foundry does not show this bug.
8. **A damaged setting is never treated as empty.** Refuse the write, keep one copy with `scripts/backup.js`, and warn the GM once. Take that copy before the setting's lock, never inside it.

## When something fails

9. **Undo with the shared helpers** in `scripts/queue/common.js`: `giveWithUndo`, `consumeStackWithUndo`, `undoAll`. Do not write another undo loop.
10. **Undo only your own change.** Never put back a whole old copy, because it can erase someone else's save.
11. **After the save, use `afterSave`** (`scripts/after-save.js`) for the log line and for publishing definitions. If those fail, the save still counts.
