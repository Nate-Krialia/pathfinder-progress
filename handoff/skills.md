# Skills Specification (`.claude/skills/<name>/SKILL.md`)

Create each skill at `.claude/skills/<name>/SKILL.md` with YAML frontmatter containing `name` and `description` (written cleanly with trigger phrases so Claude loads each skill on demand).

---

## 1. `spec-router` (Priority: High)

- **Path:** `.claude/skills/spec-router/SKILL.md`
- **Frontmatter:**
  - `name: spec-router`
  - `description: Route any task in pathfinder-progress to the authoritative spec docs, subsystem scripts/, and test files without loading unrelated 40-70 KB docs.`
- **Body instructions:**
  1. **Precedence rules (which doc wins when specs disagree):**
     - `docs/11b-hub-addendum.md` beats `docs/10-stage2-decisions.md` and `docs/11-hub-design.md` (difficulty is hidden from players everywhere, stripped at the source).
     - `docs/11c-discovery-addendum.md` beats `docs/11b-hub-addendum.md` (material effects are learned per material per item class, not per recipe; recipe overrides are learned per recipe).
     - `docs/11d-item-editor-addendum.md` defines the Item Editor, Material Creator, effect builder, and v0.22.0 condition/GM-hook behavior (afflictions are out).
     - `docs/22-tags-slice1.md` defines the tag ledger, slot `needs`/`kind`, tag `effectBlocks`/caps, frozen crafts (`tagCrafted`), crafted-item ingredients, and tag inheritance.
  2. **Large-doc rule:** Never read `docs/10-stage2-decisions.md` or `docs/13`–`docs/21` gate docs whole; `Grep` for section headings or terms and read only the matching slice.
  3. **Subsystem map:**

| Subsystem | Spec Doc(s) | Code (`scripts/...`) | Tests (`tests/...`) |
|---|---|---|---|
| Data model, schemas, resolver, player strip | `docs/01-data-model.md`, `docs/08-foundry-integration.md`, `docs/10-stage2-decisions.md` | `scripts/data/`, `scripts/config.js` | `schema.test.js`, `validate.test.js`, `resolver.test.js`, `output-refs.test.js`, `player-defs-*.test.js` |
| PF2e adapter & target effects | `docs/08-foundry-integration.md`, `docs/11d-item-editor-addendum.md`, `docs/probes/11d-targets-probe.md`, `docs/21-stage11d-effects-gate.md` | `scripts/adapter/`, `scripts/effects/` | `adapter.test.js`, `adapter-items.test.js`, `effects-*.test.js`, `gate21.test.js` |
| Crafting & outcomes | `docs/03-crafting.md` | `scripts/crafting/` | `plan.test.js`, `outcome.test.js`, `recipes.test.js`, `difficulty.test.js` |
| Research & downtime | `docs/02-research.md`, `docs/11c-discovery-addendum.md` | `scripts/research/`, `scripts/downtime/`, `scripts/skill-xp/` | `research-*.test.js`, `downtime.test.js`, `work-*.test.js` |
| Stations & workshop upgrades | `docs/07-stations.md`, `docs/02-research.md` | `scripts/stations/`, `scripts/workshop/` | `stations.test.js`, `workshop-*.test.js` |
| Gathering & exploration | `docs/04-gathering.md`, `docs/05-exploration.md` | `scripts/gathering/`, `scripts/exploration/` | `gather-*.test.js`, `exploration*.test.js` |
| Commissions & queue / relay | `docs/06-commissions.md`, `docs/08-foundry-integration.md` | `scripts/commissions/`, `scripts/queue/`, `scripts/socket.js`, `scripts/gm-log.js` | `commissions*.test.js`, `queue*.test.js`, `review-app.test.js`, `gm-log.test.js`, `wiring.test.js` |
| Downtime Hub | `docs/11-hub-design.md`, `docs/11b-hub-addendum.md`, `docs/18-stage11b-gate.md` | `scripts/hub/` | `hub-*.test.js`, `gate18.test.js` |
| Compendium, discovery & leads | `docs/11c-discovery-addendum.md`, `docs/19-stage11c-gate.md` | `scripts/compendium/`, `scripts/discovery/` | `compendium-*.test.js`, `discovery-*.test.js`, `experiments-*.test.js`, `leads.test.js`, `gate19.test.js` |
| Item Editor & Material Creator | `docs/11d-item-editor-addendum.md`, `docs/20-stage11d-gate.md` | `scripts/editor/` | `editor-*.test.js`, `gate20.test.js` |
| Tag system & audit | `docs/22-tags-slice1.md` | `scripts/tags/`, `scripts/audit/` | `tags-*.test.js` |

---

## 2. `player-safety` (Priority: High)

- **Path:** `.claude/skills/player-safety/SKILL.md`
- **Frontmatter:**
  - `name: player-safety`
  - `description: Mandatory checklist and leak-test guide before adding or modifying any field, payload, socket handler, chat message, actor/item flag, or Hub view.`
- **Body instructions:**
  1. **What must never reach players** (in return values, queue rows, previews, Compendium books, actor/item flags, chat messages, or player definitions):
     - DCs, roll totals, natural d20s, percentages, odds, or difficulty wording (`LEAK_WORDS` in `scripts/effects/plain.js`, `CHAT_LEAK` in `tests/helpers.js`).
     - Node charges, region spawn tables, exploration DCs, node ladders.
     - Material `effects`, `classEffects`, `lossChance`, `effectBlocks`, `recipeOverrides`, editor presentation fields (`EDITOR_ONLY_FIELDS`), and `research` tracks (players see only `hasTrack` boolean and plain stage names: Just started / Getting somewhere / Nearly there).
     - Recipe `overrides`, `output`, `craftLevel`, `researchProject`, `tagOverrides`.
     - Condition `value`, `save`/`saveType`, `dc`, `applyCondition` raw objects (players see only `plain` lines from `forPlayer` / `plainLines` in `scripts/effects/plain.js`).
     - Tag ledger entries, item tags/tiers on ledger-only PF2e items, slot `needs`, slot `kind`, tag `priority`, tag `effectBlocks`, `caps`, `contributions`, `capNotes`, `tagCrafted`, `passCap`, `inherited` (players see only `optional` + `fits` `{ id, name }` for their own items).
     - GM free-text log notes (`scripts/gm-log.js`).
  2. **Canonical strip & guard points:**
     - `stripForPlayer` in `scripts/data/playerSet.js` and `runDefinitionsFor` / `gatherFacts` / `publishDefinitions` in `scripts/data/playerDefs.js` (the one `definitionsFor` path).
     - `forPlayer` / `rolesForPlayer` in `scripts/effects/plain.js`.
     - `senderOf` in `scripts/queue/common.js` (never trust a client-supplied actor/user id).
     - `returnQueued` / `whisper` in `scripts/queue/store.js` & `scripts/chat.js` (private rejections whisper only to owners + GM, never public chat; no GM-only whispers carrying DCs/totals/percentages since Foundry delivers every chat message to every client).
  3. **Honor-system wording check (`tests/docs.test.js`):**
     - Never write "GM-only pack", "spoiler protection", "recipes are secret", or "players cannot read" in docs, comments, labels, or `module.json`. Call pack/document visibility an **honor system**.
  4. **Mandatory red-green leak tests:**
     - Add assertions using `findLeaks` (`scripts/effects/plain.js`), `findTagLeaks`, `findCanaries`, and `chatLeaks` (`tests/helpers.js`) — see `tests/effects-pure.test.js` (`test("LEAK SCAN: ...")`) for the exact pattern.
     - Prove the test **fails** if a GM-only key or canary value is left unstripped, then verify it passes after stripping.

---

## 3. `run-tests` (Priority: High)

- **Path:** `.claude/skills/run-tests/SKILL.md`
- **Frontmatter:**
  - `name: run-tests`
  - `description: Run and verify pathfinder-progress unit tests, Playwright Chromium layout tests, docs checks, and compendium pack builds.`
- **Body instructions:**
  - **Full suite:** `npm test` (runs `node --test "tests/*.test.js"`).
  - **Single test file:** `node --test tests/<file>.test.js` (faster iteration while working in one subsystem).
  - **Layout tests without silent skips:** `tests/hub-layout.test.js` (and `effects-layout.test.js`) require Chromium.
    - Linux/Codespace (bash): `npx playwright install --with-deps chromium` (or `npx playwright install chromium`), then `REQUIRE_CHROMIUM=1 npm test`.
    - Windows (PowerShell): `$env:REQUIRE_CHROMIUM="1"; npm test`.
  - **Build packs:** `npm run build:packs` (`node build/pack.mjs`) — validates `content/` and compiles packs into gitignored `packs/`.
  - **Common failure modes:**
    - `tests/docs.test.js`: triggered by forbidden secrecy wording in `CLAUDE.md`, `README.md`, `module.json`, `build/pack.mjs`, `scripts/**/*.js`, or `docs/{01,02,10}*.md`.
    - `tests/gateNN.test.js`: triggered by gate doc bullet formatting violations, step renumbering, or `e2e/gateNN.steps.mjs` click-script regressions.

---

## 4. `gate-doc`

- **Path:** `.claude/skills/gate-doc/SKILL.md`
- **Frontmatter:**
  - `name: gate-doc`
  - `description: Author or extend a real-Foundry gate doc (docs/NN-*-gate.md) and its matching format/e2e test (tests/gateNN.test.js).`
- **Body instructions:**
  - **Standing format (enforced by `tests/gate20.test.js` lines 116-136):**
    - Every step's `"What to do and see"` is a short bullet list (`- ...`), **one action per bullet**, in exact execution order (e.g., `- Click New material`, `- Type ...`, `- Press Create`).
    - Verification is its own bullet starting with `You should see:`.
    - No long paragraphs (>200 chars) outside bullets; keep each bullet concise (<=700 chars).
    - Copy-paste GM console block follows the bullets.
  - **Append-only numbering:** Never renumber steps once a gate has been run. Append new steps at the end and repeat the `CLEANUP` step at the end (`Step K` repeats `CLEANUP` so a partial rerun still cleans up).
  - **Matching test:** Create or update `tests/gateNN.test.js` by copying the format assertion block from `tests/gate20.test.js` and verifying `CLEANUP` resets actors/records/items/tracks/audit cleanly.

---

## 5. `e2e-click-script`

- **Path:** `.claude/skills/e2e-click-script/SKILL.md`
- **Frontmatter:**
  - `name: e2e-click-script`
  - `description: Write or update e2e/gateNN.steps.mjs click scripts shared between fake-Foundry jsdom tests and the real-Foundry Playwright runner.`
- **Body instructions:**
  - Reference `e2e/README.md` and `e2e/gate20.steps.mjs` / `e2e/gate21.steps.mjs` as examples.
  - Export `{ before: { [stepNumber]: async ctx => {} }, after: { [stepNumber]: async ctx => {} } }`.
  - Use only `ctx` (`{ driver, drivers, state, extras, assert, wait, step }`) and `driver` methods (`click`, `set`, `clickSelector`, `seen`, `unseen`, `text`, `count`, `attr`, `prop`, `pick`, `evaluate`).
  - **Banned constructs (lint-enforced by runner):** No `import`, `require`, `process`, `fetch`, `eval`, `Function`.
  - Route non-UI test actions (resizing windows, scripting dice, fake chat messages, real PF2e strikes) through `ctx.extras`.
  - Wire into `tests/gateNN.test.js` via `e2e/driver-dom.mjs`.

---

## 6. `content-authoring`

- **Path:** `.claude/skills/content-authoring/SKILL.md`
- **Frontmatter:**
  - `name: content-authoring`
  - `description: Add or edit seed definitions and recipes under content/definitions/ and content/recipes/ while respecting schemas, tiers, and config.`
- **Body instructions:**
  - Read `scripts/data/schemas.js` for the exact `kind` shape (`material`, `tag`, `note`, `recipe`, `blueprint`, `nodeType`, `region`, `station`, `town`) and `content/recipes/recipe-longsword-basic.json` / `content/definitions/*.json` for examples.
  - Follow Design Pillar 7: **one quality axis** — tier is baked into the material type (1..5), no separate grades.
  - Keep tunable numbers in `scripts/config.js` (`TIER_RANGES`, `CRAFT_LEVEL_RANGE`, `TAGS`, `EFFECTS`, etc.), never hardcoded.
  - Remember: **Editor content (`editorDefinitions`) lives in world settings, never in packs**; seed files in `content/` are compiled into packs by `build/pack.mjs`.
  - Validate every change with `node --test tests/schema.test.js tests/validate.test.js tests/recipes.test.js` and `npm run build:packs`.

---

## 7. `relayed-handler`

- **Path:** `.claude/skills/relayed-handler/SKILL.md`
- **Frontmatter:**
  - `name: relayed-handler`
  - `description: Implement or modify a player-to-GM socketlib relay handler or queued action safely.`
- **Body instructions:**
  - Players cannot write world settings, scenes, or compendiums directly — relay via `scripts/socket.js` and `scripts/queue/relay.js` (`guard`, `Refusal`, `refusal`, `unwrap`).
  - Always identify the caller via `senderOf(payload, context)` (`scripts/queue/common.js`) and verify ownership (`assertOwner`), never trusting client-supplied ids.
  - Return refusals as plain-reason data (`refusal("...")`); whisper queue rejections (`returnQueued`) to owners + GM, never public chat.
  - **Foundry flag-merge rule:** updating actor/item/token flags merges keys rather than replacing. Explicitly write `paused: false` or `foundry.data.operators.ForcedDeletion` to clear a key.
  - Handle Hub focus requests after relayed writes by waiting for the update echo / re-render before focusing (`tests/hub-echo.test.js`).
  - Always pair with a `tests/*-wiring.test.js` test.

---

## 8. `console-check`

- **Path:** `.claude/skills/console-check/SKILL.md`
- **Frontmatter:**
  - `name: console-check`
  - `description: Author or update GM console check blocks (docs/12-console-checks.md style) verified by tests/console-checks.test.js.`
- **Body instructions:**
  - Touch only the throwaway fixtures: scene `"Expedition Test"`, user `"Test"`, and actors `"Gate Hero"` and `"Gate Absent"`.
  - Refuse to start (changing nothing) if downtime is already open, anything is queued, another character holds downtime days, or the scene already has anchors/nodes.
  - Follow SETUP -> CHECK -> CLEANUP structure so `tests/console-checks.test.js` executes the exact code blocks against `main.js` in fake Foundry.

---

## 9. `release`

- **Path:** `.claude/skills/release/SKILL.md`
- **Frontmatter:**
  - `name: release`
  - `description: Prepare a slice summary, CHANGELOG entry, version bump (only when cutting a release), and CI verification.`
- **Body instructions:**
  - **Mid-slice / unreleased work:** Add bullets under `## Unreleased (...)` in `CHANGELOG.md` and do **NOT** bump `module.json` `version` (follows the `Tag system, Slice N` convention in git history).
  - **Cutting a versioned release:** Bump `version` in `module.json`, move `Unreleased` notes under the new version heading in `CHANGELOG.md`, and use commit style `vX.Y.Z: <summary>`.
  - Run `REQUIRE_CHROMIUM=1 npm test` and `npm run build:packs` before committing.
  - Note `.github/workflows/release.yml` builds and uploads `module-${{ github.sha }}` artifacts + rolling `dev` prerelease on pushes to `main` and `claude/**`.
