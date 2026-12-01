# Claude Code Customization Handoff (`pathfinder-progress`)

This folder is a self-contained implementation spec for setting up **Claude Code** rules, skills, subagents, slash commands, and hooks in this repository. It is written so that **Claude Code** (in a GitHub Codespace or via Claude Code on the web) can read these files and create the `.claude/` structure and nested `CLAUDE.md` files directly.

## Repo Snapshot

- **Project:** `pathfinder-progress` v0.22.0 — a Foundry VTT (`14.369`) / PF2e (`8.6.1`) module (`module.json`, `scripts/config.js` `TARGETS`) that replaces PF2e crafting with modular slot-based recipes, research tracks, node gathering, exploration, commissions, a Downtime Hub, an Item Editor, and a GM-only tag/effect system.
- **Language & Build:** Plain ESM JavaScript under `scripts/` (~20 subsystem folders), JSON seed content under `content/definitions/` and `content/recipes/`, compiled into Foundry packs by `npm run build:packs` (`build/pack.mjs`).
- **Tests:** ~85 `node --test` suites in `tests/` using fake Foundry + jsdom (`tests/fake-world.js`, `tests/fake-application.js`, `tests/helpers.js`), plus Playwright Chromium layout tests (`tests/hub-layout.test.js`, enforced with `REQUIRE_CHROMIUM=1`) and shared click scripts (`e2e/*.steps.mjs`) that run on both jsdom (`e2e/driver-dom.mjs`) and real Foundry.
- **CI:** `.github/workflows/release.yml` runs on `main` and `claude/**` branches with `REQUIRE_CHROMIUM=1 npm test` and `npm run build:packs`.
- **Core invariant:** Preventing **GM-only data leaks** (DCs, odds, percentages, natural d20s, tags, `needs`, ledger tiers, `effectBlocks`, research tracks, GM notes, node charges) to player clients, actor flags, item data, previews, or chat messages — while honoring `tests/docs.test.js` (recipe visibility is an **honor system**, never promise secrecy).

## Contents of `handoff/`

| File | What it specifies | Target files to create/update |
|---|---|---|
| [`rules.md`](./rules.md) | Root `CLAUDE.md` cleanup + 4 scoped nested `CLAUDE.md` files | `CLAUDE.md` (light edit), `tests/CLAUDE.md`, `docs/CLAUDE.md`, `e2e/CLAUDE.md`, `scripts/adapter/CLAUDE.md` |
| [`skills.md`](./skills.md) | 9 progressive-disclosure skills | `.claude/skills/<name>/SKILL.md` |
| [`agents.md`](./agents.md) | 5 specialized subagents | `.claude/agents/<name>.md` |
| [`commands-hooks.md`](./commands-hooks.md) | 4 slash commands + committed project settings/hooks | `.claude/commands/<name>.md`, `.claude/settings.json` |

## Implementation Runbook (for Claude)

Follow this order when implementing inside a GitHub Codespace or Claude Code web session:

1. **Read `CLAUDE.md` and all files in `handoff/`.**
2. **Rules first (`handoff/rules.md`):**
   - Clean up the stale target-version line in root `CLAUDE.md` (and optionally trim the gate-doc format paragraph once moved to `docs/CLAUDE.md`, leaving a 1-line pointer).
   - Create `tests/CLAUDE.md`, `docs/CLAUDE.md`, `e2e/CLAUDE.md`, and `scripts/adapter/CLAUDE.md`.
   - Keep root `CLAUDE.md` concise so all design pillars and global rules stay intact.
3. **Skills next (`handoff/skills.md`):**
   - Start with the highest-leverage 3: `player-safety`, `spec-router`, and `run-tests`.
   - Then create the remaining 6: `gate-doc`, `e2e-click-script`, `content-authoring`, `relayed-handler`, `console-check`, and `release`.
   - Verify every file lives at `.claude/skills/<name>/SKILL.md` and has valid YAML frontmatter (`name`, `description`).
4. **Subagents (`handoff/agents.md`):**
   - Start with `leak-reviewer` and `spec-researcher`, then add `pillar-reviewer`, `test-triager`, and `gate-doc-writer`.
   - Verify every file lives at `.claude/agents/<name>.md` with valid frontmatter (`name`, `description`, `tools`, `model`).
5. **Slash commands & settings (`handoff/commands-hooks.md`):**
   - Create `.claude/commands/review-leaks.md`, `new-gate.md`, `new-content.md`, and `finish-slice.md`.
   - Create `.claude/settings.json` with allowlisted commands and fast, idempotent hooks (`SessionStart`, `PostToolUse`, `Stop`).
6. **Verify everything:**
   - Run `npm test` (and `REQUIRE_CHROMIUM=1 npm test` if Chromium is available) and `npm run build:packs`.
   - Specifically verify `node --test tests/docs.test.js` still passes (make sure no new `.md` file triggers anything unexpected if `docs.test.js` is ever expanded, and keep honor-system wording accurate everywhere).
   - Smoke-test one slash command or invoke `leak-reviewer` on a sample diff if running interactively.
7. **Cleanup (optional):**
   - Once `.claude/` and the nested `CLAUDE.md` files are committed and verified, you may delete `handoff/` in a follow-up commit or keep it archived as a design record.

## Note on Antigravity (Optional / Deferred)

This handoff targets **Claude Code** as the primary environment. If Antigravity is ever used on this repo later, it can reuse the same rules and skills without duplicating content by adding:
- A root `AGENTS.md` containing `@[CLAUDE.md](./CLAUDE.md)` plus pointers to the nested `CLAUDE.md` files.
- `.agents/skills.json` pointing to `.claude/skills`.
