# Slash Commands & Settings/Hooks Specification

---

## 1. Slash Commands (`.claude/commands/*.md`)

Create these 4 project slash commands in `.claude/commands/`:

### `.claude/commands/review-leaks.md` (`/review-leaks`)
- Prompt body:
  - Invoke the `leak-reviewer` subagent on the current `git diff` (staged + unstaged, or against `main` if clean) and also run `node --test tests/docs.test.js tests/effects-pure.test.js tests/player-defs-pure.test.js`.
  - Summarize any `FAIL` findings and exact canary assertions to add before committing.

### `.claude/commands/new-gate.md` (`/new-gate <NN> <feature>`)
- Arguments: `$ARGUMENTS` (`<NN>` gate number and `<feature>` short description).
- Prompt body:
  - Load `gate-doc` and `e2e-click-script` skills.
  - Inspect the most recent gate (`docs/21-stage11d-effects-gate.md`, `tests/gate21.test.js`, `e2e/gate21.steps.mjs`, and `tests/gate20.test.js` format checks).
  - Delegate drafting `docs/<NN>-<slug>-gate.md`, `tests/gate<NN>.test.js`, and `e2e/gate<NN>.steps.mjs` to `gate-doc-writer`, then run `node --test tests/gate<NN>.test.js`.

### `.claude/commands/new-content.md` (`/new-content <kind> <id>`)
- Arguments: `$ARGUMENTS` (`<kind>` e.g. `material`, `recipe`, `tag`, `nodeType`, `region`, `station` and `<id>` slug).
- Prompt body:
  - Load `content-authoring` skill and read the matching schema in `scripts/data/schemas.js` plus an existing sample in `content/definitions/` or `content/recipes/`.
  - Create the JSON file, run `node --test tests/schema.test.js tests/validate.test.js tests/recipes.test.js`, and run `npm run build:packs`.

### `.claude/commands/finish-slice.md` (`/finish-slice`)
- Prompt body:
  - Run `REQUIRE_CHROMIUM=1 npm test` and `npm run build:packs`.
  - Run both `leak-reviewer` and `pillar-reviewer` subagents on the full branch diff against `main`.
  - Follow `release` skill to verify `CHANGELOG.md` (`Unreleased` vs versioned release) and `module.json`, reporting readiness to commit/push.

---

## 2. Committed Project Settings & Hooks (`.claude/settings.json`)

Create `.claude/settings.json` (committed to the repo so Codespaces and Claude Code web sessions pick it up automatically; keep machine-local overrides in `.claude/settings.local.json`, which should be gitignored if used).

### Recommended `permissions.allow`
```json
{
  "permissions": {
    "allow": [
      "Bash(npm test*)",
      "Bash(REQUIRE_CHROMIUM=1 npm test*)",
      "Bash(node --test *)",
      "Bash(npm run build:packs*)",
      "Bash(git status*)",
      "Bash(git diff*)",
      "Bash(git log*)"
    ]
  }
}
```

### Recommended `hooks`

Make hooks **fast and idempotent** in GitHub Codespaces / web sessions:

1. **`SessionStart` (install deps & Chromium only when missing):**
   - Check `[ -d node_modules ] || npm ci`
   - Check if Playwright Chromium binary exists before running `npx playwright install chromium` (or `npx playwright install --with-deps chromium` on Linux when missing), so `REQUIRE_CHROMIUM=1 npm test` works out of the box without burning minutes on every resume.
2. **`PostToolUse` (matcher: `Edit|Write`):**
   - Lightweight shell check: inspect the edited file path from hook stdin JSON.
   - If the path is under `e2e/*.steps.mjs`, immediately verify no banned tokens (`import`, `require`, `process`, `fetch`, `eval`, `Function`) appear.
   - If the path is under `scripts/<subsystem>/` or `content/`, print a concise reminder of the matching `node --test tests/<subsystem>*.test.js` command (or run `tests/schema.test.js` / `tests/validate.test.js` quickly if `content/` changed) rather than running the full 85-file suite on every single edit.
3. **`Stop` (end-of-turn safety reminder):**
   - Check `git diff --name-only` for player-boundary files (`scripts/data/playerSet.js`, `scripts/data/playerDefs.js`, `scripts/effects/plain.js`, `scripts/queue/`, `scripts/tags/`, `scripts/hub/`, `scripts/compendium/`, `scripts/discovery/`).
   - If any of those were modified in the working tree and haven't been checked yet, output a short reminder to run `/review-leaks` before finalizing.

> **Note on hook portability:** GitHub Codespaces and Claude Code web run Linux (`bash` + `jq` or `node -e` to parse hook JSON). Prefer `node -e` one-liners in `.claude/settings.json` hook commands so they do not depend on `jq` being preinstalled and work identically across environments.
