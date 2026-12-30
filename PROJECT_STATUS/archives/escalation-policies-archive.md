# Archived escalation policies

**Status:** ARCHIVED 2026-12-30. **Ignore these for escalation.**

**Live policy from now on:** `.cursor/rules/lean-agent-process.mdc` § Escalation policy (D-96).

Do not dispatch, retry, or repair from any policy listed here.

## Archived policies

| Policy | What it used to do | Why it is ignored |
|--------|--------------------|-------------------|
| D-19 stall-advisor | 2nd same-fingerprint fail → Grok stall advice | Replaced by D-96 |
| D-50 / D-54 / D-55 / D-62 | 3rd fail → Grok↔Sonnet Agree → Grok implement; Ship Verifier fails counted toward that ladder; extra D-62 rounds | Replaced by D-96 |
| D-60 four-pass | Sonnet instruct → build → Grok adversarial → Sonnet verify | Replaced by D-94 HIGH review; not an escalation path |
| D-92 Composer-repair takeover | One Composer repair, then Grok takes the scope | Replaced by D-96 |
| D-94 5-step ladder | Composer → Grok → Composer → Grok writes → Sonnet | Replaced by D-96 steps 1–8 |
| Max-3 Composer repair loops | Repeat Composer fixes up to 3 times | Replaced by D-96 |
| 2-fail Sonnet diagnose-only | 2nd fail → Sonnet diagnose, Composer implements | Replaced by D-96 |
| Opus 4.6 fallback | Older Opus as security/repair fallback | Replaced by latest catalog Opus on D-96 steps 5–8 |
| Composer 2.5 Fast / Grok 4.5–4.6 Fast | Fast implementer or reviewer routing | Fast OFF; Grok High Fast never used |

Historical decision text remains in `PROJECT_STATUS/DECISIONS.md` and `PROJECT_STATUS/DECISIONS_ARCHIVE.md` for archaeology only.

## What D-96 kept from those policies

- Always latest catalog Grok, Composer, Sonnet, and Opus
- Fast OFF; Grok High Fast never used
- BLOCKED for missing env/credentials
- Writer cannot be the sole verifier
- D-04 fix-closure and D-03 evidence
- Optional first-fail self-trace
- Sol visual authority stays separate
- CI Sonnet backup stays separate from ladder Sonnet
- HIGH Grok review stays separate
- Away batches use the same ladder
- Dan approves merge and deploy
- Final stop is a report to Dan
