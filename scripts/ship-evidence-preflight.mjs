#!/usr/bin/env node
/**
 * D-94 — Mechanical ship-evidence preflight (cheap; no model).
 *
 * HIGH class requires a valid security-gate-id and an allowlisted model: line in
 * `## Review evidence` or `<!-- review-evidence -->` (plain `label: value` lines;
 * do not wrap labels in backticks). Presence-only — does not prove a model ran.
 * Dropped tokens (do not require): sonnet-instruct, high-risk-adversarial,
 * sonnet-verify, solution-verifier, build-checker, ship-verifier.
 *
 * Usage:
 *   node scripts/ship-evidence-preflight.mjs --file path/to/report.txt
 *   node scripts/ship-evidence-preflight.mjs --class high-risk --file …
 *
 * Exit 0 = PASS; exit 1 = FAIL (missing tokens).
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  extractGateModelSlugs,
  extractReviewEvidenceText,
  hasValidSecurityGateId,
  isAcceptedGrokReviewerSlug,
  REQUIRED_REVIEWER_SLUG,
} from "./gate-check.mjs";

const { values } = parseArgs({
  options: {
    file: { type: "string" },
    stdin: { type: "boolean", default: false },
    class: { type: "string", default: "default" },
    help: { type: "boolean", default: false },
  },
  allowPositionals: false,
});

if (values.help) {
  console.log(`ship-evidence-preflight.mjs (D-94)
  --file <path>     Report text to scan
  --stdin           Read report from stdin
  --class <name>    tiny-fast-safe | default | high-risk | t2-prod-sensitive | medium | low
`);
  process.exit(0);
}

function readBody() {
  if (values.file) return readFileSync(values.file, "utf8");
  if (values.stdin || !process.stdin.isTTY) {
    return readFileSync(0, "utf8");
  }
  console.error("ERROR: provide --file or --stdin");
  process.exit(2);
}

const rawBody = readBody();
const body = extractReviewEvidenceText(rawBody) || rawBody;
const shipClass = values.class || "default";

/** @type {Record<string, string[]>} */
const REQUIRED = {
  "tiny-fast-safe": [],
  low: [],
  default: [],
  medium: [],
  "t2-prod-sensitive": [],
  "high-risk": ["security-gate-id", "model"],
};

const needed = REQUIRED[shipClass] || REQUIRED.default;
const missing = [];

for (const key of needed) {
  if (key === "security-gate-id") {
    if (/security-gate-id:\s*[`"'*\s]*not\s+run\b/i.test(body)) {
      missing.push("security-gate-id (NOT RUN rejected)");
      continue;
    }
    if (!hasValidSecurityGateId(body)) {
      missing.push("security-gate-id");
    }
  } else if (key === "model") {
    const slugs = extractGateModelSlugs(body);
    const hasAcceptedGrok = slugs.some((s) => isAcceptedGrokReviewerSlug(s, null));
    if (!hasAcceptedGrok) {
      missing.push(
        `model: ${REQUIRED_REVIEWER_SLUG} (exact slug; preflight has no PR — legacy 4.6 only via CI GATE_PR_NUMBER on #258/#259)`,
      );
    }
  }
}

if (missing.length) {
  console.error("ship-evidence-preflight: FAIL");
  console.error("Missing or malformed:");
  for (const m of missing) console.error(`  - ${m}`);
  console.error(
    "HIGH requires security-gate-id (UUID or bc-<uuid>) and an allowlisted model: line. Dropped D-60/D-65 tokens are not required.",
  );
  process.exit(1);
}

console.log(`ship-evidence-preflight: PASS (class=${shipClass})`);
process.exit(0);
