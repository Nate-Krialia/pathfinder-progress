# Rules Specification (`CLAUDE.md` + Nested `CLAUDE.md`)

Claude Code loads the root `CLAUDE.md` unconditionally and loads nested `<dir>/CLAUDE.md` files automatically when reading or editing files inside those directories. Moving directory-specific instructions into nested `CLAUDE.md` files keeps the root `CLAUDE.md` focused on cross-cutting pillars and global invariants.

---

## 1. Root `CLAUDE.md` (Light Cleanup Only)

Preserve all **Design pillars** and **Global rules for every task** in `CLAUDE.md`. Make only these targeted updates:

1. **Remove/update stale assumption:**
   - Under `## Unconfirmed assumptions`, line 79 says:
     `- Foundry and PF2e system target versions (confirm before building).`
   - `module.json` and `scripts/config.js` (`TARGETS`) already pin **Foundry `14.369`** and **PF2e `8.6.1`**, and `docs/probes/11d-targets-probe.md` + `tests/docs.test.js` were verified against them. Update or remove that bullet (e.g., move target versions to a short `## Targets` note or delete the unconfirmed bullet).
2. **Delegate directory details:**
   - Keep the 1-line summary of the **Gate doc format** rule in root `CLAUDE.md` (so it's never missed), and move or link the detailed checklist into `docs/CLAUDE.md`.
   - Keep all leak-scan, honor-system, resolver, adapter, flag-merge, and queued-handler rules in root `CLAUDE.md` because they apply across `scripts/`, `tests/`, and `docs/`.

---

## 2. `tests/CLAUDE.md`

Create `tests/CLAUDE.md` with these rules:

- **Test runner & environment:**
  - Run the suite with `npm test` (`node --test "tests/*.test.js"`) or a single file with `node --test tests/<name>.test.js`.
  - `tests/hub-layout.test.js` uses Playwright Chromium. Always run with `REQUIRE_CHROMIUM=1` when verifying UI/layout changes so tests fail rather than silently skipping.
- **Test fakes & shared fixtures:**
  - Use `tests/fake-world.js` and `tests/fake-application.js` for Foundry world/actor/item/ApplicationV2 simulation, and `tests/helpers.js` (`asPage`, `source`, `seedRecords`, `openDowntime`, `MATERIAL`, `SILVER`, `FANG`, `RECIPE`, `FANG_RECIPE`) rather than inventing new mocks.
  - Note Foundry flag-merge parity: the test fake mimics real Foundry by merging flag updates. Always clear keys explicitly (`paused: false`) or via `foundry.data.operators.ForcedDeletion`.
- **Leak & canary tests (mandatory for player-facing changes):**
  - Use `CHAT_LEAK` and `chatLeaks(messages)` from `tests/helpers.js` for chat assertions.
  - Use `findTagLeaks(payload, { ledgerOnlyRefs, neededTags })` and `findCanaries(payloads, canaries)` from `tests/helpers.js` for tag/ledger/effect payloads.
  - Use `findLeaks(value, "$", keys)` and `GM_ONLY_KEYS` / `EFFECT_SECRET_KEYS` from `scripts/effects/plain.js` (see `tests/effects-pure.test.js`) for condition/save/DC/effect leaks.
  - **Red-green requirement:** every new leak scan test must demonstrably **fail** when a GM-only field or canary is left in the stripped payload, and pass once `stripForPlayer` / `forPlayer` / `definitionsFor` strips it.
- **Honor-system doc checks:**
  - `tests/docs.test.js` enforces that `CLAUDE.md`, `docs/01`, `docs/02`, `docs/10`, `README.md`, `module.json`, `build/pack.mjs`, and `scripts/**/*.js` never promise secrecy for recipes/packs (e.g., never write "GM-only pack", "spoiler protection", "recipes are secret", "cannot be read by players").
- **Gate format tests:**
  - Every new real-Foundry gate doc `docs/NN-...-gate.md` must have a `tests/gateNN.test.js` that validates its bullet/step format (copy the pattern from `tests/gate20.test.js`) and runs any linked `e2e/gateNN.steps.mjs` via `e2e/driver-dom.mjs`.

---

## 3. `docs/CLAUDE.md`

Create `docs/CLAUDE.md` with these rules:

- **Do not read huge docs whole by default:**
  - Files like `docs/10-stage2-decisions.md` (~64 KB) and gate docs (`docs/13`–`docs/21`, 30–71 KB each) are large. Search for headings/keywords with `Grep` first and read only the matching section.
- **Spec precedence (when older and newer docs disagree):**
  - `docs/11b-hub-addendum.md` overrides `docs/10-stage2-decisions.md` and `docs/11-hub-design.md` (difficulty is hidden from players everywhere, stripped at the source).
  - `docs/11c-discovery-addendum.md` overrides `docs/11b-hub-addendum.md` (material effects are learned per material per **item class**, not per recipe; recipe overrides are learned per recipe).
  - `docs/11d-item-editor-addendum.md` defines the Item Editor, Material Creator, effect builder, and v0.22.0 condition/GM-hook decisions (afflictions are out).
  - `docs/22-tags-slice1.md` defines the GM-only tag ledger, slot `needs`/`kind`, tag `effectBlocks`/caps, frozen crafts (`tagCrafted`), crafted-item ingredients, and tag inheritance.
- **Gate doc format (standing rule):**
  - Each step's `"What to do and see"` must be a short bullet list (`- ...`), **one action per bullet**, in the exact order the user performs them (e.g., `- Click New material`).
  - What the user should verify must be its own bullet starting with `You should see:`.
  - No long prose paragraphs outside bullets; the copy-paste console code block follows the bullets.
  - **Never renumber steps** once a gate has been run; append new steps at the end and repeat the `CLEANUP` step at the end so only new steps need re-running.
- **Honor-system wording (`tests/docs.test.js`):**
  - Never describe recipe packs or Foundry documents as secret or unreadable by players. Always call visibility an **honor system**.

---

## 4. `e2e/CLAUDE.md`

Create `e2e/CLAUDE.md` with these rules:

- **Purpose:** Click scripts in `e2e/gateNN.steps.mjs` are written once and executed against two targets: fake Foundry + jsdom (`tests/gateNN.test.js` via `e2e/driver-dom.mjs`) and real Foundry in Chromium (`foundry-e2e-kit`).
- **Contract (`e2e/README.md`):**
  - Default export: `{ before: { [stepNumber]: async ctx => {} }, after: { [stepNumber]: async ctx => {} } }`.
  - `ctx` provides `{ driver, drivers, state, extras, assert, wait, step }`.
  - `driver` methods: `click(action, where?)`, `set(selector, value, event?)`, `clickSelector(selector)`, `seen(regex, selector?)`, `unseen(regex, selector?)`, `text(selector?)`, `count(selector)`, `attr(selector, name)`, `prop(selector, name)`, `pick(key)`, `evaluate(fn, arg)` (pure function, no closures).
- **Strict runner lint rules (refused if violated):**
  - **Forbidden:** `import`, `require`, `process`, `fetch`, `eval`, `Function`. Scripts may only use `ctx`.
  - Target-specific actions (window resize, scripted dice, fake chat messages, real PF2e strikes) must go through `ctx.extras`, never directly in the step script.

---

## 5. `scripts/adapter/CLAUDE.md`

Create `scripts/adapter/CLAUDE.md` with these rules:

- **Single PF2e boundary:**
  - `scripts/adapter/pf2e.js` is the **only** file allowed to read PF2e actor/item data structures, system fields, skills, damage types, or level DCs.
  - `scripts/adapter/pf2e-effects.js` is the **only** file that reads PF2e chat-message shapes, rolls secret target saving throws on the GM client against the target token's actor, and applies conditions.
- **Design pillar reminder:**
  - Never call, hook into, or depend on PF2e's built-in crafting rules.
  - Keep PF2e 8.6.1 / Foundry 14.369 compatibility assumptions grounded in `docs/probes/11d-targets-probe.md` and covered by `tests/adapter.test.js` and `tests/adapter-items.test.js`.
