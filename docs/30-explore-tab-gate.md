# 30 Explore tab gate: the Hub's Explore tab, slice 1 (real Foundry)

Run in a real world on PF2e 8.6.1 with a **GM window** and an **incognito Player window logged in as the user "Test"**. Every step is labelled **[GM]** or **[Player]**. **Each step's instructions are a short bullet list, one action per bullet, in the order you do them; what you should see afterwards is its own bullet starting "You should see:".** Steps are never renumbered once run; new steps are appended.

**Status: the plan for the Pipeline agent.** This file holds the step list, the words on screen and the `data-action` names; the runnable SETUP and step blocks (`e2e/steps/gate30.steps.mjs`) are written by the Pipeline agent from it. Every block must print at least one `REPORT` line on every run, and a FAIL line must print each value it compared.

**What the tab does** (`docs/11-hub-design.md`, Explore):
- Region cards (name, danger pill Low / Moderate / High, "At least N days") for the regions the player holds today: a region whose scene tag is on a scene one of the party's characters is on or is viewing.
- The player's own modifier on each skill option; a days stepper (minimum is the region's days, maximum 10, never more than the free days); **Queue N days of exploring** with a plain reason line when it is off; queued rows with **Cancel**. The queue request is relayed to the GM client (as a gather is) from the Explore hardening round, so it needs a connected GM: with none the Player sees **The GM isn't connected right now, so this can't be done yet.** and nothing is queued.
- **Search the area** with a reason line when it is off, and the server's result line afterwards. **Things you've spotted** lists NAMES only.
- The Hub never shows a DC, odds, a charge count, a tier, or how many nodes exist or remain. Force combat is GM-only and is never set from the Hub. One whisper after an expedition resolves is a later slice and is NOT checked here.

**What SETUP plants** (throwaway "Gate G30" things, in-memory definitions are put back on a rerun): a region `gate-g30-field` (scene tag `gate-g30-field`, 2 days, skills Survival and Nature) and the scene **Gate G30 Field** tagged with it, with six hidden anchors; the character **Gate G30 Hero** owned by Test, with a token on that scene, and **Gate G30 Other** (no token on the scene); downtime open with 12 days. CLEANUP removes every one and is safe to run twice.

**Reading the data-action names:** `select-region`, `set-explore-skill`, `explore-days-down`, `explore-days-up`, `queue-explore`, `search-area`, `cancel-queued`.

## Step 1 [GM] and [Player]: force-reload, then check who and what version you are

**What to do and see:**
- Force-reload BOTH windows first (Ctrl+Shift+R) and wait for the world to finish loading.
- Run the version block in the GM window, then in the Player window.
- You should see: the GM's name with `true` in the GM window and `Test` with `false` in the Player window, and the same module version in both.

## Step 2 [GM]: SETUP

**What to do and see:**
- Make **Gate G30 Field** the active scene.
- Run the SETUP block in the GM window.
- You should see: the region, the scene with a tag and six anchors, two characters, downtime open with 12 days. A rerun says `already: "set up"`.

## Step 3 [Player]: the list, the detail and the closed states

**What to do and see:**
- Open the Hub for Gate G30 Hero and press the **Explore** tab.
- You should see: a card **Gate G30 Field** with the pill **Moderate danger** and **At least 2 days**; the right side says **Pick a place on the left.** (or shows the region when it is the only one); **Things you've spotted** says **Nothing spotted yet.**
- Click the card (`select-region`).
- You should see: the skills **Survival** and **Nature**, each with your own modifier (for example **+7**); no DC, no percentage, no word about difficulty anywhere on the tab.
- You should see: **Queue 2 days of exploring** is off, with the reason **Choose a skill to roll with first.** under it; pressing it queues nothing.

## Step 4 [Player]: queue, step the days, cancel

**What to do and see:**
- Click **Survival** (`set-explore-skill`).
- Click the days up arrow once (`explore-days-up`), then the down arrow once (`explore-days-down`).
- You should see: the days read **3 days**, then **2 days**; the down arrow is off at 2 (the region's minimum).
- Click **Queue 2 days of exploring** (`queue-explore`).
- You should see: the status line **Queued: Gate G30 Field, 2 days. Waiting on the GM.**, a queued row **Gate G30 Field: 2 days** with **Cancel**, and the free days down by 2. The line stays after Foundry's own update arrives a moment later.
- Click **Cancel** (`cancel-queued`).
- You should see: **Cancelled: Gate G30 Field. Your days came back.**, the row gone and the free days back.

## Step 5 [Player]: not enough days, and downtime closed

**What to do and see:**
- [GM] set Gate G30 Hero's free days to 1 (run the small block the Pipeline agent provides).
- [Player] with the region and skill chosen, look at the Queue button.
- You should see: it is off, with **This takes 2 days and you have 1 free.**
- [GM] end downtime (`api.downtime.end()`).
- You should see: the Queue button is off with **Downtime isn't open right now**; the list, the skills and **Search the area** still work.

## Step 6 [Player]: search the area, once

**What to do and see:**
- [GM] put downtime back (12 days) and make sure the Hero has not searched this scene.
- [Player] click **Search the area** (`search-area`).
- You should see: a result line from the module ("You search the area." with or without "You spot: ..."); it carries no number and no DC.
- You should see: **Things you've spotted** lists the names of what was spotted (names only: no tier, no node type word that reveals a tier, no count of how many exist).
- Click **Search the area** again.
- You should see: **You have already searched this area.** and nothing else changes.

## Step 7 [Player]: no scene, and no token

**What to do and see:**
- Switch the Player window to a scene with no token for the Hero (or close the scene).
- You should see: **Search the area** is off with **Open the scene you're on first.** (no scene) or the character's name followed by **has no token on this scene.**; a click on it does nothing.
- Switch back to **Gate G30 Field**.
- You should see: the button is live again without closing the Hub (the tab redraws when the scene changes).

## Step 8 [Player]: the spotted list follows the map

**What to do and see:**
- [GM] run **Clear map** on the scene.
- [Player] look at **Things you've spotted**.
- You should see: the names are gone (a node whose token no longer exists is not listed), with no error.

## Step 9 [Player] and [GM]: the leak scan

**What to do and see:**
- [Player] run the scan block in the Player window: it reads the text of the whole Explore tab and the Hub's model.
- You should see: `REPORT leak scan: clean`. The block fails if the text holds a DC, a percentage, a charge count, a tier, `spawn`, or `explorationDC`.
- [GM] run the GM log check.
- You should see: nothing the Player saw was ever a chat message with a DC or a total.

## Step 10 [GM]: CLEANUP

**What to do and see:**
- Run the CLEANUP block in the GM window (it is safe to run twice).
- You should see: each Gate G30 thing named as removed, then **nothing to remove** on a rerun.

## Step 11 [GM] and [Player]: a damaged expedition record switches searching off and repair brings it back

**What to do and see:**
- [GM] run the small block the Pipeline agent provides: it keeps a copy of the setting, then adds one broken scene record named `gate-g30-broken` (a text instead of a record) to the `explorationState` setting.
- [Player] make sure Gate G30 Hero has not searched, then click **Search the area** (`search-area`).
- You should see: the line **Searching isn't available right now. Ask the GM.** and no other words (nothing that says why). The Hero's search is still available afterwards (no attempt was used up).
- [GM] look at the notifications and the console.
- You should see: one warning that the saved expedition state is damaged and a copy was kept (only one, even after a second try); the setting `tagBackup` holds one `explorationState` copy.
- [GM] run `await game.modules.get("pathfinder-progress").api.explore.repair()`.
- You should see: `{ repaired: true, dropped: ["gate-g30-broken"] }` and every other scene's record unchanged.
- [Player] click **Search the area** again.
- You should see: the normal result line (a search works again).

## Step 12 [GM]: CLEANUP (repeated)

**What to do and see:**
- Run the CLEANUP block in the GM window again (it also removes `gate-g30-broken` and the `explorationState` copy in `tagBackup` if it is still there). It is safe to run twice.
- You should see: each Gate G30 thing named as removed, then **nothing to remove** on a rerun.

## Step 13 [GM]: plant a node for the Hero to gather from

**What to do and see:**
- Run the small block the Pipeline agent provides in the GM window (it needs Gate G30 Field active and downtime open): it places one revealed herb node with three charges on the scene, next to the Hero's token, and adds it to the Hero's list of spotted nodes (the same entry a search writes).
- You should see: `REPORT` lines naming the node and its charges (GM side only; the Player never sees them) and `planted: true`.

## Step 14 [Player]: the spotted node offers Gather

**What to do and see:**
- Open the Hub for Gate G30 Hero, press the **Explore** tab.
- You should see: under **Things you've spotted** the node's name with **Checking with the GM…** for a moment, then one **Gather** button per skill the node takes, each with the Hero's own modifier (for example **Nature Your modifier +7**).
- You should see: no tier, no DC, no charge count, no "free charge" or "claimed" wording anywhere on the tab.

## Step 15 [Player]: queue a gather, then cancel it

**What to do and see:**
- Click one **Gather** button (`gather-node`).
- You should see: the status line **Queued: Gather at <node name>. Waiting on the GM.**, **Queued** under the node (its Gather buttons gone), and a row **Gather at <node name>** with **Cancel** in the waiting list.
- [GM] run the check block: the node holds one claimed charge and the Hero has one queued gather (GM side only).
- Click **Cancel** (`cancel-queued`).
- You should see: **Cancelled: Gather at <node name>.**, the row gone and the Gather buttons back.
- [GM] run the check block again: the claim is gone.

## Step 16 [Player]: a node that ran out says only one neutral line

**What to do and see:**
- [GM] run the block that claims all three charges of the node (as other players' queued gathers would).
- [Player] with the Hub still open, click a **Gather** button that is still on screen (the Hub has not asked again yet), or reopen the tab and look.
- You should see: **Not available right now** and nothing else: no "depleted", no "charge", no "claimed", no "has not been found" and no name of a reason, on the status line or anywhere on the page. The Gather buttons are gone after the Hub asks again.
- You should see: nothing was queued for the Hero.

## Step 17 [Player] and [GM]: no GM, and a damaged record

**What to do and see:**
- [GM] put the node back to three free charges and close the GM window.
- [Player] reload the Hub while no GM is connected, open the **Explore** tab.
- You should see: the node's name with **Not available right now** and no Gather button (the Hub could not ask).
- [GM] log back in and reopen the GM window; [Player] switch tabs and back.
- You should see: the Gather buttons again.
- [Player] leave the Hub open on the Gather buttons.
- [GM] run the block that adds one broken scene record to the `explorationState` setting.
- [Player] click **Gather** on the node.
- You should see: **Not available right now**, nothing queued, and no word about a damaged record on the Player's screen.
- [GM] run `await game.modules.get("pathfinder-progress").api.explore.repair()`.
- You should see: `{ repaired: true, dropped: [...] }` naming the broken record, and the Gather buttons work again.

## Step 18 [Player]: two characters, each with its own nodes

**What to do and see:**
- [GM] give the Test user Owner on Gate G30 Other as well and plant one spotted node for Gate G30 Other on the scene it stands on (the block the Pipeline agent provides).
- [Player] open the Hub, press **Switch character** and pick Gate G30 Other, then the **Explore** tab.
- You should see: Other's own node only, never the Hero's; **Checking with the GM…** while it asks, then Gather buttons with Other's own modifiers.
- Switch back to Gate G30 Hero.
- You should see: the Hero's node and its Gather buttons again.

## Step 19 [GM]: CLEANUP (repeated again)

**What to do and see:**
- Run the CLEANUP block in the GM window again (it also removes the planted nodes, the queued gathers and the broken scene record). It is safe to run twice.
- You should see: each Gate G30 thing named as removed, then **nothing to remove** on a rerun.

