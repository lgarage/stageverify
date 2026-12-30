# StageVerify session summary (~2 KB cap)

**Process SSOT:** `lean-agent-process.mdc` (PR #257 / D-94).

## Last shipped
**v0.0.365** — vendor Complete delivery (PR #249). Dan iPhone retest pending.

## Standing policy
- **D-97:** after branch checks/reviews pass, auto-merge, verify the merge, and auto-deploy verified updates while StageVerify is still being built. Do not ask Dan. Escalate only if the ladder is exhausted, access is unavailable, or a preference decision is required.
- **Risk tier:** `npm run gate:tier` before coding (path rules in `gate-check.mjs`); Composer never self-labels tier.
- **HIGH:** rules/auth/billing/`functions/` (not `lib/`)/CI gate; ambiguous → HIGH. Reviewer = latest allowlisted Grok (today **`grok-4.7-high`**); `cursor-grok-4.6-high` PR **#258**/**#259** only. Evidence **`model:`** = gate slug (**`model-self-report:`** optional).
- **256k:** standard window; `context-used:` from Agents context ring or `n/a`.
- **Escalation (D-96, follow from now on):** only live ladder. Previous escalation policies archived/ignored. Always latest Grok, Composer, Sonnet, and Opus. Fast OFF. **Grok High Fast never used.** Steps 1–8; Opus reports to Dan. CI Sonnet backup only on `requiresSonnetBackup()`.
- **Review evidence:** plain `label: value` in `## Review evidence` (no backticks on labels).
- **Gate merges:** if `gate-check` would force open-PR re-review, merge/close/batch those PRs first.
- **CI watch:** builders stop at PR handoff; orchestrator or Spot watches CI.

## Session start (lean)
1. Read **PR #257 process** + **this file** only.
2. `git fetch origin main && git pull origin main`; confirm `a69dc81c` (PR #257) is ancestor of HEAD (`git merge-base --is-ancestor a69dc81c HEAD`).
3. Open `CURRENT_STATE.md`, `MEMORY.md`, `DECISIONS.md`, `MODEL_DOSSIER.md` **only when the task needs them**.

## HIGH PR workflow
Commit → HIGH review that SHA → draft PR with `reviewed-commit:`; later commits re-review unless fixture-only (`post-review-commits:`).
