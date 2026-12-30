# StageVerify session summary (~2 KB cap)

**Process SSOT:** `lean-agent-process.mdc` (PR #257 / D-94).

## Last shipped
**v0.0.365** — vendor Complete delivery (PR #249). Dan iPhone retest pending.

## Standing policy
- **MVP done** — Dan approves every merge/deploy; no auto-merge/deploy.
- **Risk tier:** `npm run gate:tier` before coding (path rules in `gate-check.mjs`); Composer never self-labels tier.
- **HIGH:** rules/auth/billing/`functions/` (not `lib/`)/CI gate; ambiguous → HIGH. Reviewer **`grok-4.7-high`**; `cursor-grok-4.6-high` PR **#258**/**#259** only. Evidence **`model:`** = gate slug (**`model-self-report:`** optional).
- **256k:** standard window; `context-used:` from Agents context ring or `n/a`.
- **Models + ladder (D-96):** Grok `grok-4.7-high` + Composer `composer-2.5` (both Fast OFF, 256k Grok). **Grok High Fast is never used.** Repairs steps 1–8: Sonnet/Opus review; Grok then Sonnet then Opus repair; Opus reports to Dan. CI Sonnet `claude-sonnet-5-thinking-high` only on `requiresSonnetBackup()`.
- **Review evidence:** plain `label: value` in `## Review evidence` (no backticks on labels).
- **Gate/process merges:** merge/close/batch open PRs (**#258**/**#259**) before gate changes.
- **CI watch:** builders stop at PR handoff; orchestrator or Spot watches CI.

## Session start (lean)
1. Read **PR #257 process** + **this file** only.
2. `git fetch origin main && git pull origin main`; confirm `a69dc81c` (PR #257) is ancestor of HEAD (`git merge-base --is-ancestor a69dc81c HEAD`).
3. Open `CURRENT_STATE.md`, `MEMORY.md`, `DECISIONS.md`, `MODEL_DOSSIER.md` **only when the task needs them**.

## HIGH PR workflow
Commit → HIGH review that SHA → draft PR with `reviewed-commit:`; later commits re-review unless fixture-only (`post-review-commits:`).
