#!/usr/bin/env node
/**
 * PR evidence gate checker — mechanical presence-only verification for HIGH-tier diffs (D-94).
 *
 * HIGH (security-gate-id required): all `functions/` except `lib/` (D-28); firestore.rules;
 * auth/PIN/roles; billing; CI/gate config (.github/workflows, firebase.json, gate-check,
 * install-git-hooks, ship-evidence-preflight, root package.json scripts / firebase major).
 *
 * Sonnet backup (Grok + claude-sonnet model lines) mechanically required on firestore.rules,
 * auth/PIN/roles, and billing/money paths — not on gate-config-only HIGH.
 * UI / copy / docs are LOW — no security-gate-id.
 *
 * src/** auth heuristic (/auth|session|token|guard|login|pin|role/i) is approximate fail-up.
 *
 * The check does not validate review verdicts (PASS/FAIL/HIGH) or that a model actually ran
 * with the requested settings — presence-only by design (D-28). Typed PR text is not
 * trustworthy invocation proof; record `actual model invocation evidence:` separately.
 * The **security-gate-id value** must be a lowercase UUID or `bc-<uuid>`; `NOT RUN`,
 * empty, and junk id values fail.
 *
 * Model line (D-94 / D-38): HIGH requires `model:` matching ALLOWED_GATE_MODELS
 * and an accepted Grok reviewer slug (`grok-4.7-high` always; `cursor-grok-4.6-high`
 * only when GATE_PR_NUMBER is 258 or 259). Sonnet escalation is additive on backup paths.
 * Missing or non-allowlist model fails mechanical CI.
 * `model:` is the gate slug only; `model-self-report:` is the reviewer's own reported name,
 * is not required, and must not satisfy `model:`.
 *
 * Self-bypass caveat: a fork PR can modify gate-check.mjs itself to neuter the check on
 * the merge ref — this gate is advisory-vs-malice; branch protection + human review
 * remain the backstop for hostile PRs. GATE_SKIP is never honored in this script (CI or local).
 *
 * Run: npm run gate:check [-- --base <ref> --head <ref> --pr-body-file <path> | --evidence-from-commits]
 * Evidence priority: env GATE_PR_BODY > --pr-body-file > --evidence-from-commits > empty.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Matches label + optional wrap punctuation + bare or bc- prefixed lowercase UUID. */
export const SECURITY_GATE_ID_RE =
  /security-gate-id:\s*[`"'*\s]*(?:bc-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

const VALID_GATE_ID_VALUE_RE =
  /^(?:bc-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const MISSING_SECURITY_GATE_ID_HINT =
  "security-gate-id: <lowercase-hex UUID 8-4-4-4-12 or bc-<uuid>>";

/**
 * @param {string} prBody
 * @returns {string | null} first token after security-gate-id: or null
 */
export function extractSecurityGateIdValue(prBody) {
  const labelIdx = prBody.search(/security-gate-id:/i);
  if (labelIdx === -1) {
    return null;
  }
  let rest = prBody.slice(labelIdx);
  const colonMatch = rest.match(/^security-gate-id:\s*/i);
  if (!colonMatch) {
    return null;
  }
  rest = rest.slice(colonMatch[0].length).replace(/^[`"'*\s]+/, "");
  const tokenMatch = rest.match(/^([^\s·|,;]+)/);
  if (!tokenMatch) {
    return null;
  }
  return tokenMatch[1].replace(/^[`"'*]+|[`"'*]+$/g, "") || null;
}

/**
 * @param {string} prBody
 * @returns {boolean}
 */
export function hasValidSecurityGateId(prBody) {
  const labelIdx = prBody.search(/security-gate-id:/i);
  if (labelIdx === -1) {
    return false;
  }
  const afterColon = prBody.slice(labelIdx).replace(/^security-gate-id:\s*/i, "");
  if (/^[`"'*\s]*not\s+run\b/i.test(afterColon)) {
    return false;
  }
  const value = extractSecurityGateIdValue(prBody);
  if (!value) {
    return false;
  }
  return VALID_GATE_ID_VALUE_RE.test(value);
}

/** Required Grok reviewer for new HIGH work (Dan: Grok 4.7, reasoning_effort HIGH, fast OFF, context 256k). */
export const REQUIRED_REVIEWER_SLUG = "grok-4.7-high";

/** Legacy Grok slug — accepted only on PR #258 and #259 (see isLegacyReviewerPr). */
export const LEGACY_REVIEWER_SLUG = "cursor-grok-4.6-high";

/** @type {readonly number[]} */
export const LEGACY_REVIEWER_PR_NUMBERS = [258, 259];

/**
 * @param {number | null | undefined} prNumber
 * @returns {boolean}
 */
export function isLegacyReviewerPr(prNumber) {
  if (prNumber == null || !Number.isFinite(prNumber)) {
    return false;
  }
  return LEGACY_REVIEWER_PR_NUMBERS.includes(Number(prNumber));
}

/**
 * @param {string} slug
 * @param {number | null | undefined} prNumber
 * @returns {boolean}
 */
export function isAcceptedGrokReviewerSlug(slug, prNumber) {
  if (slug === REQUIRED_REVIEWER_SLUG) {
    return true;
  }
  if (slug === LEGACY_REVIEWER_SLUG) {
    return isLegacyReviewerPr(prNumber);
  }
  return false;
}

/** Parse/extract list (exact slug match). Legacy 4.6-high is parsed but PR-scoped in checkEvidence. */
export const ALLOWED_GATE_MODELS = [
  REQUIRED_REVIEWER_SLUG,
  LEGACY_REVIEWER_SLUG,
  "claude-sonnet-5-thinking-high",
];

/** @deprecated Use ALLOWED_GATE_MODELS — kept for tests referencing primary slug */
export const REQUIRED_MODEL_LINE = `model: ${ALLOWED_GATE_MODELS[0]}`;

export const MISSING_MODEL_LINE_HINT = `model: <allowlisted slug per D-38 (${ALLOWED_GATE_MODELS.join(" | ")})>`;

export const MISSING_GROK_MODEL_HINT =
  `model: ${REQUIRED_REVIEWER_SLUG} (Grok 4.7, reasoning_effort HIGH, fast OFF, context 256k) — required; ${LEGACY_REVIEWER_SLUG} only on PR #258/#259`;

export const MISSING_SONNET_BACKUP_HINT =
  "model: claude-sonnet-5-thinking-high — required in addition to Grok on rules/auth/billing paths";

export const AUTHOR_GATE_ID_HINT =
  "security-gate-id must not equal the PR author agent id (use reviewer Task id or bc-<uuid>)";

const SONNET_GATE_MODEL = "claude-sonnet-5-thinking-high";

// Legacy 4.6-high counts only on PR #258/#259 so copied 4.6 evidence on a new PR fails mechanical CI.

/** @param {string} slug */
function escapeRegExp(slug) {
  return slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Remove `model-self-report:` fields so a self-reported name cannot satisfy `model:`.
 * Not a required evidence field — open PRs that only have `model:` stay valid.
 * @param {string} text
 * @returns {string}
 */
export function stripModelSelfReportFields(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => !/^[ \t>*`-]*model-self-report\s*:/i.test(line))
    .map((line) => line.replace(/[ \t]*model-self-report\s*:[^\n]*/gi, ""))
    .join("\n");
}

/**
 * Exact whole-slug match after `model:` — suffixes like `-fast` must not match shorter slugs.
 * @param {string} text
 * @returns {string[]} allowlisted slugs found (deduped, preference order)
 */
export function extractGateModelSlugs(text) {
  const scanned = stripModelSelfReportFields(text);
  /** @type {string[]} */
  const found = [];
  for (const slug of ALLOWED_GATE_MODELS) {
    const re = new RegExp(
      `(?<![\\w-])model:\\s*${escapeRegExp(slug)}(?![a-z0-9.-])`,
      "i",
    );
    if (re.test(scanned) && !found.includes(slug)) {
      found.push(slug);
    }
  }
  return found;
}

/**
 * @param {string} prBody
 * @returns {boolean}
 */
export function hasAllowedGateModel(prBody) {
  return extractGateModelSlugs(extractReviewEvidenceText(prBody)).length > 0;
}

/** Labels that may appear wrapped in Markdown backticks inside review-evidence sections. */
const REVIEW_EVIDENCE_LABEL_UNWRAP_RE =
  /(?:^|[\n\r])[\t >*-]*`((?:security-gate-id|model|reviewed-commit|post-review-commits|actual model invocation evidence|model-self-report|context-used|accuracy-verdict|fallback-from):)`\s*/gi;

/**
 * Canonical review evidence uses plain `label: value` lines (optional `-` list prefix).
 * Unwrap `` `label:` `` list markers only — not whole-line inline code spans.
 * @param {string} text
 * @returns {string}
 */
export function normalizeReviewEvidenceMarkdown(text) {
  return text.replace(REVIEW_EVIDENCE_LABEL_UNWRAP_RE, (match, label) => {
    const lead = match.startsWith("\n") || match.startsWith("\r") ? "\n" : "";
    return `${lead}${label} `;
  });
}

/**
 * Remove fenced code blocks (` ``` ` or ` ~~~ `, min length 3, matching close).
 * @param {string} text
 * @returns {string}
 */
export function stripFencedCodeBlocks(text) {
  const lines = text.split(/\r?\n/);
  /** @type {string[]} */
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const fenceOpen = lines[i].match(/^( {0,3})(`{3,}|~{3,})(.*)$/);
    if (!fenceOpen) {
      out.push(lines[i]);
      i += 1;
      continue;
    }
    const openLen = fenceOpen[2].length;
    const fenceChar = fenceOpen[2][0];
    i += 1;
    let closed = false;
    while (i < lines.length) {
      const closeLine = lines[i].match(/^( {0,3})(`+|~+)\s*$/);
      if (closeLine && closeLine[2][0] === fenceChar && closeLine[2].length >= openLen) {
        i += 1;
        closed = true;
        break;
      }
      i += 1;
    }
    if (!closed) {
      break;
    }
  }
  return out.join("\n");
}

/**
 * Remove inline `code` spans (one or more backticks, CommonMark-matched close).
 * @param {string} text
 * @returns {string}
 */
export function stripInlineCodeSpans(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const tickRun = text.slice(i).match(/^(`+)/);
    if (!tickRun) {
      out += text[i];
      i += 1;
      continue;
    }
    const tickLen = tickRun[1].length;
    let j = i + tickLen;
    let closedAt = -1;
    while (j < text.length) {
      if (text[j] !== "`") {
        j += 1;
        continue;
      }
      let k = j;
      while (k < text.length && text[k] === "`") {
        k += 1;
      }
      const closeLen = k - j;
      // CommonMark: closing run length must match; neither edge may extend a longer ` run.
      if (
        closeLen === tickLen &&
        (j === 0 || text[j - 1] !== "`") &&
        (k >= text.length || text[k] !== "`")
      ) {
        closedAt = k;
        break;
      }
      j += 1;
    }
    if (closedAt === -1) {
      // Fail-closed: unclosed opener drops through EOL so inner labels cannot satisfy the gate.
      const lineEnd = text.indexOf("\n", i);
      i = lineEnd === -1 ? text.length : lineEnd;
      continue;
    }
    i = closedAt;
  }
  return out;
}

/**
 * @param {string} text
 * @returns {[number, number][]} [start, end) ranges for inline code spans (unclosed runs through EOL).
 */
export function findInlineCodeSpanRanges(text) {
  /** @type {[number, number][]} */
  const ranges = [];
  let i = 0;
  while (i < text.length) {
    const tickRun = text.slice(i).match(/^(`+)/);
    if (!tickRun) {
      i += 1;
      continue;
    }
    const tickLen = tickRun[1].length;
    let j = i + tickLen;
    let closedAt = -1;
    while (j < text.length) {
      if (text[j] !== "`") {
        j += 1;
        continue;
      }
      let k = j;
      while (k < text.length && text[k] === "`") {
        k += 1;
      }
      const closeLen = k - j;
      if (
        closeLen === tickLen &&
        (j === 0 || text[j - 1] !== "`") &&
        (k >= text.length || text[k] !== "`")
      ) {
        closedAt = k;
        break;
      }
      j += 1;
    }
    if (closedAt === -1) {
      const lineEnd = text.indexOf("\n", i);
      closedAt = lineEnd === -1 ? text.length : lineEnd;
    }
    ranges.push([i, closedAt]);
    i = closedAt;
  }
  return ranges;
}

/**
 * @param {number} start
 * @param {number} end
 * @param {[number, number][]} inlineRanges
 * @returns {boolean}
 */
function rangeOverlapsInlineCode(start, end, inlineRanges) {
  return inlineRanges.some(([a, b]) => start < b && end > a);
}

/**
 * @param {number} index
 * @param {[number, number][]} inlineRanges
 * @returns {boolean}
 */
function positionInsideInlineCode(index, inlineRanges) {
  return inlineRanges.some(([a, b]) => index >= a && index < b);
}

/**
 * Drop fenced blocks and inline code spans so examples cannot satisfy presence checks.
 * @param {string} text
 * @returns {string}
 */
export function stripMarkdownCodeExamples(text) {
  const withoutFences = stripFencedCodeBlocks(text);
  return stripInlineCodeSpans(withoutFences);
}

/**
 * Review evidence only — not docs/examples in code spans or fenced blocks.
 * @param {string} rawBody
 * @returns {string}
 */
export function extractReviewEvidenceText(rawBody) {
  const withoutFences = stripFencedCodeBlocks(rawBody);
  const inlineRanges = findInlineCodeSpanRanges(withoutFences);

  const htmlRe =
    /<!--\s*review-evidence\s*-->([\s\S]*?)<!--\s*\/review-evidence\s*-->/gi;
  let htmlInner = null;
  let htmlMatch;
  while ((htmlMatch = htmlRe.exec(withoutFences)) !== null) {
    const blockStart = htmlMatch.index;
    const blockEnd = blockStart + htmlMatch[0].length;
    if (!rangeOverlapsInlineCode(blockStart, blockEnd, inlineRanges)) {
      htmlInner = htmlMatch[1].trim();
      break;
    }
  }
  if (htmlInner !== null) {
    return stripMarkdownCodeExamples(normalizeReviewEvidenceMarkdown(htmlInner));
  }

  const headingRe = /^##\s+Review evidence[ \t]*$/gim;
  let headingMatch;
  while ((headingMatch = headingRe.exec(withoutFences)) !== null) {
    if (positionInsideInlineCode(headingMatch.index, inlineRanges)) {
      continue;
    }
    const afterHeading = withoutFences.slice(
      headingMatch.index + headingMatch[0].length,
    );
    const nextHeading = afterHeading.search(/^##\s/m);
    const section = nextHeading === -1 ? afterHeading : afterHeading.slice(0, nextHeading);
    return stripMarkdownCodeExamples(normalizeReviewEvidenceMarkdown(section.trim()));
  }

  return stripMarkdownCodeExamples(rawBody);
}

/**
 * @param {string} id
 * @returns {string}
 */
export function normalizeAgentId(id) {
  return id.replace(/^bc-/i, "").toLowerCase();
}

/**
 * @param {string} rawBody PR body (for footer agent links)
 * @param {string | null | undefined} envAuthor GATE_PR_AUTHOR_AGENT
 * @returns {Set<string>} normalized uuid hex (no bc- prefix)
 */
export function extractAuthorAgentIds(rawBody, envAuthor) {
  /** @type {Set<string>} */
  const ids = new Set();
  if (envAuthor && String(envAuthor).trim()) {
    ids.add(normalizeAgentId(String(envAuthor).trim()));
  }
  const linkRe =
    /cursor\.com\/(?:agents|background-agent)\/(?:bc-)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
  let m;
  while ((m = linkRe.exec(rawBody)) !== null) {
    ids.add(normalizeAgentId(m[1]));
  }
  return ids;
}

/**
 * @param {string} gateIdValue raw id token (may include bc-)
 * @param {Set<string>} authorIds normalized ids
 * @returns {boolean}
 */
export function gateIdEqualsAuthor(gateIdValue, authorIds) {
  if (!gateIdValue || authorIds.size === 0) {
    return false;
  }
  return authorIds.has(normalizeAgentId(gateIdValue));
}

const AUTH_HEURISTIC = /auth|session|token|guard|login|pin|role/i;

export const HIGH_GATE_CONFIG_RE =
  /^(?:\.github\/workflows\/|firebase\.json$|scripts\/gate-check\.mjs$|scripts\/install-git-hooks\.mjs$|scripts\/ship-evidence-preflight\.mjs$)/;

/**
 * @param {string} filePath
 * @returns {string[]}
 */
export function classifyPath(filePath) {
  const p = filePath.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  /** @type {string[]} */
  const tags = [];

  if (
    p.startsWith("docs/") ||
    p.startsWith("PROJECT_STATUS/") ||
    p.startsWith(".cursor/") ||
    p.startsWith("functions/lib/") ||
    p === "AGENTS.md" ||
    /^README/i.test(p)
  ) {
    tags.push("excluded");
  }

  if (p === "firestore.rules") {
    tags.push("high-risk");
  }
  if (HIGH_GATE_CONFIG_RE.test(p)) {
    tags.push("high-risk");
  }
  if (p.startsWith("src/") && AUTH_HEURISTIC.test(p)) {
    tags.push("high-risk");
  }
  if (p.startsWith("functions/") && !p.startsWith("functions/lib/")) {
    tags.push("high-risk");
  }
  if (/billing/i.test(p) && (p.startsWith("src/") || p.startsWith("functions/"))) {
    if (!tags.includes("high-risk")) tags.push("high-risk");
  }

  if (p.startsWith("src/")) {
    tags.push("substantive-ship");
  }
  if (p.startsWith("public/")) {
    tags.push("substantive-ship");
  }
  if (p === "index.html") {
    tags.push("substantive-ship");
  }
  if (p.startsWith("functions/src/")) {
    tags.push("substantive-ship");
  }
  if (p.startsWith("scripts/") && p.endsWith(".mjs") && !p.endsWith(".test.mjs")) {
    tags.push("substantive-ship");
  }

  return tags;
}

/**
 * Sonnet backup (Grok + Sonnet model lines) — rules, auth/PIN/roles, billing/money only.
 * @param {string} filePath
 * @returns {boolean}
 */
export function requiresSonnetBackup(filePath) {
  const p = filePath.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  if (p === "firestore.rules") {
    return true;
  }
  const inProduct = p.startsWith("src/") || p.startsWith("functions/");
  if (!inProduct) {
    return false;
  }
  if (AUTH_HEURISTIC.test(p)) {
    return true;
  }
  return /billing|money/i.test(p);
}

/**
 * @param {boolean} envValue
 * @returns {boolean} gate-check never honors GATE_SKIP (testable)
 */
export function shouldHonorGateSkip(_env = process.env) {
  return false;
}

/** @returns {boolean} */
export function honorsGateSkip() {
  return false;
}

/**
 * @param {string | undefined} version
 * @returns {number | null}
 */
function parseMajorVersion(version) {
  if (typeof version !== "string" || !version) {
    return null;
  }
  const stripped = version.replace(/^[\^~>=<]+/, "");
  const match = stripped.match(/^(\d+)/);
  return match ? Number.parseInt(match[1], 10) : null;
}

/**
 * @param {Record<string, unknown> | null | undefined} baseJson
 * @param {Record<string, unknown> | null | undefined} headJson
 * @returns {boolean}
 */
export function packageJsonHighRisk(baseJson, headJson) {
  if (!baseJson || !headJson) {
    return false;
  }

  const baseScripts = JSON.stringify(baseJson.scripts ?? {});
  const headScripts = JSON.stringify(headJson.scripts ?? {});
  if (baseScripts !== headScripts) {
    return true;
  }

  for (const depKey of ["dependencies", "devDependencies"]) {
    const baseDeps = /** @type {Record<string, string> | undefined} */ (baseJson[depKey]);
    const headDeps = /** @type {Record<string, string> | undefined} */ (headJson[depKey]);
    const baseFirebase = baseDeps?.firebase;
    const headFirebase = headDeps?.firebase;
    if (baseFirebase && headFirebase) {
      const baseMajor = parseMajorVersion(baseFirebase);
      const headMajor = parseMajorVersion(headFirebase);
      if (baseMajor !== null && headMajor !== null && baseMajor !== headMajor) {
        return true;
      }
    }
  }

  return false;
}

export const MISSING_REVIEWED_COMMIT_HINT = "reviewed-commit: <7-40 hex sha of reviewed commit>";

/**
 * @param {string} rawBody
 * @returns {string | null}
 */
export function extractReviewedCommit(rawBody) {
  const evidence = extractReviewEvidenceText(rawBody);
  const m = evidence.match(/reviewed-commit:\s*([0-9a-f]{7,40})/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * @param {string} rawBody
 * @returns {string[]}
 */
export function extractPostReviewCommits(rawBody) {
  const evidence = extractReviewEvidenceText(rawBody);
  const m = evidence.match(/post-review-commits:\s*([^\n]+)/i);
  if (!m) {
    return [];
  }
  return m[1]
    .split(/\s+/)
    .map((s) => s.replace(/[,;`]/g, "").trim())
    .filter((s) => /^[0-9a-f]{7,40}$/i.test(s))
    .map((s) => s.toLowerCase());
}

/**
 * Test fixture paths only — not *.test.mjs or general test logic.
 * @param {string} p
 * @returns {boolean}
 */
export function isTestFixturePath(p) {
  const norm = p.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  if (/(?:^|\/)(?:fixtures|testdata|__fixtures__)(?:\/|$)/i.test(norm)) {
    return true;
  }
  const base = norm.split("/").pop() ?? norm;
  return /fixture/i.test(base);
}

/**
 * Prefix-safe SHA compare (minimum 7 hex).
 * @param {string | null | undefined} a
 * @param {string | null | undefined} b
 * @returns {boolean}
 */
export function shaEquals(a, b) {
  if (!a || !b) {
    return false;
  }
  const na = a.toLowerCase();
  const nb = b.toLowerCase();
  if (na === nb) {
    return true;
  }
  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length < 7) {
    return false;
  }
  return longer.startsWith(shorter);
}

/**
 * @param {string | null | undefined} listedSha
 * @param {string} commitSha
 * @param {string[]} listedPostReviewCommits
 * @returns {boolean}
 */
function postReviewCommitListed(listedSha, commitSha, listedPostReviewCommits) {
  if (listedSha && shaEquals(listedSha, commitSha)) {
    return true;
  }
  return listedPostReviewCommits.some((s) => shaEquals(s, commitSha));
}

/**
 * HIGH-tier reviewed-commit policy (presence + fixture-only follow-ups).
 * @param {{
 *   reviewedCommit: string | null,
 *   headSha: string | null,
 *   commitsAfter: { sha: string, files: string[] }[] | null,
 *   listedPostReviewCommits: string[],
 * }} input
 * @returns {{ pass: boolean, reason?: string }}
 */
export function evaluateReviewedCommit(input) {
  const { reviewedCommit, headSha, commitsAfter, listedPostReviewCommits } = input;

  if (!reviewedCommit) {
    return { pass: false, reason: MISSING_REVIEWED_COMMIT_HINT };
  }
  if (headSha && shaEquals(reviewedCommit, headSha)) {
    return { pass: true };
  }
  if (commitsAfter === null) {
    return { pass: false, reason: "reviewed-commit: cannot resolve commits after reviewed SHA (fail-up)" };
  }
  if (commitsAfter.length === 0) {
    return { pass: false, reason: MISSING_REVIEWED_COMMIT_HINT };
  }

  for (const commit of commitsAfter) {
    const files = commit.files.filter(Boolean);
    if (files.length === 0) {
      continue;
    }
    const allFixture = files.every((f) => isTestFixturePath(f));
    if (!allFixture) {
      return {
        pass: false,
        reason: `reviewed-commit: non-fixture changes after review (${commit.sha.slice(0, 7)})`,
      };
    }
    if (!postReviewCommitListed(null, commit.sha, listedPostReviewCommits)) {
      return {
        pass: false,
        reason: "post-review-commits: list every fixture-only commit after reviewed-commit",
      };
    }
  }

  return { pass: true };
}

/**
 * @param {string[]} filePaths
 * @returns {boolean}
 */
function isLowSingleSrcUiDiff(filePaths) {
  let substantiveSrcCount = 0;
  for (const file of filePaths) {
    const tags = classifyPath(file);
    if (tags.includes("high-risk")) {
      return false;
    }
    if (tags.includes("excluded")) {
      continue;
    }
    const p = file.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
    if (p.startsWith("src/") && tags.includes("substantive-ship")) {
      substantiveSrcCount++;
      continue;
    }
    return false;
  }
  return substantiveSrcCount === 1;
}

/**
 * @param {string[]} filePaths
 * @param {{ packageJsonHighRisk?: boolean }} [options]
 * @returns {"HIGH" | "MEDIUM" | "LOW"}
 */
export function classifyDiffTier(filePaths, options = {}) {
  if (options.packageJsonHighRisk === true) {
    return "HIGH";
  }
  if (!filePaths?.length) {
    return "LOW";
  }

  let substantiveCount = 0;
  for (const file of filePaths) {
    const tags = classifyPath(file);
    if (tags.includes("high-risk")) {
      return "HIGH";
    }
    if (tags.includes("substantive-ship")) {
      substantiveCount++;
    }
    if (tags.length === 0) {
      return "HIGH";
    }
    const p = file.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
    if (p === "package.json" && !tags.includes("excluded")) {
      return "HIGH";
    }
  }

  const allExcluded = filePaths.every((f) => classifyPath(f).includes("excluded"));
  if (allExcluded) {
    return "LOW";
  }
  if (substantiveCount >= 2) {
    return "MEDIUM";
  }
  if (isLowSingleSrcUiDiff(filePaths)) {
    return "LOW";
  }

  const hasNonExcluded = filePaths.some((f) => !classifyPath(f).includes("excluded"));
  if (hasNonExcluded) {
    return "MEDIUM";
  }

  return "LOW";
}

/**
 * @param {string} ref
 * @returns {string | null}
 */
function resolveGitSha(ref) {
  try {
    return execFileSync("git", ["rev-parse", ref], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    })
      .trim()
      .toLowerCase();
  } catch {
    return null;
  }
}

/**
 * @param {string | null} reviewedCommit
 * @param {string} headRef
 * @returns {{ sha: string, files: string[] }[] | null}
 */
function resolveCommitsAfterReview(reviewedCommit, headRef) {
  if (!reviewedCommit) {
    return null;
  }
  const headSha = resolveGitSha(headRef);
  if (!headSha) {
    return null;
  }
  if (shaEquals(reviewedCommit, headSha)) {
    return [];
  }
  /** @type {string} */
  let range;
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", reviewedCommit, headSha], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    range = `${reviewedCommit}..${headSha}`;
  } catch {
    return null;
  }
  let out;
  try {
    out = execFileSync("git", ["rev-list", "--reverse", range], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return null;
  }
  const shas = out
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  /** @type {{ sha: string, files: string[] }[]} */
  const commits = [];
  for (const sha of shas) {
    let filesOut;
    try {
      filesOut = execFileSync("git", ["diff-tree", "--no-commit-id", "--name-only", "-r", sha], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      return null;
    }
    commits.push({
      sha: sha.toLowerCase(),
      files: filesOut
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    });
  }
  return commits;
}

/**
 * @param {string} prBody raw PR body or evidence text
 * @param {boolean} hasHighRisk
 * @param {{
 *   requiresSonnetBackup?: boolean,
 *   authorAgentIds?: Set<string>,
 *   useRawBody?: boolean,
 *   prNumber?: number | null,
 * }} [options]
 * @returns {{ pass: boolean, missing: string[], warnings: string[] }}
 */
export function checkEvidence(prBody, hasHighRisk, options = {}) {
  /** @type {string[]} */
  const missing = [];
  /** @type {string[]} */
  const warnings = [];

  if (!hasHighRisk) {
    return { pass: true, missing, warnings };
  }

  const evidenceText = options.useRawBody ? prBody : extractReviewEvidenceText(prBody);
  const authorIds = options.authorAgentIds ?? new Set();

  if (!hasValidSecurityGateId(evidenceText)) {
    missing.push(MISSING_SECURITY_GATE_ID_HINT);
  } else {
    const gateValue = extractSecurityGateIdValue(evidenceText);
    if (gateValue && gateIdEqualsAuthor(gateValue, authorIds)) {
      missing.push(AUTHOR_GATE_ID_HINT);
    }
  }

  const slugs = extractGateModelSlugs(evidenceText);
  const needsSonnet = options.requiresSonnetBackup === true;
  const prNumber = options.prNumber ?? null;

  const hasAcceptedGrok = slugs.some((s) => isAcceptedGrokReviewerSlug(s, prNumber));
  const hasSonnet = slugs.includes(SONNET_GATE_MODEL);

  if (!hasAcceptedGrok) {
    missing.push(MISSING_GROK_MODEL_HINT);
  }

  if (needsSonnet && !hasSonnet) {
    missing.push(MISSING_SONNET_BACKUP_HINT);
  }

  if (!/actual model invocation evidence:/i.test(evidenceText)) {
    warnings.push("actual model invocation evidence: line absent");
  }

  return { pass: missing.length === 0, missing, warnings };
}

/**
 * @param {string} ref
 * @returns {Record<string, unknown> | null}
 */
function readPackageJsonAtRef(ref) {
  try {
    const raw = execFileSync("git", ["show", `${ref}:package.json`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return /** @type {Record<string, unknown>} */ (JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * @param {string} base
 * @param {string} head
 * @returns {string[] | null} null when no diff range can be resolved (fail-up in caller)
 */
function getChangedFiles(base, head) {
  /** @param {string} range */
  const diff = (range) =>
    execFileSync("git", ["diff", "--name-only", range], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  let out;
  try {
    out = diff(`${base}...${head}`);
  } catch {
    console.log(`WARN: diff ${base}...${head} failed — falling back to origin/main...${head}`);
    try {
      out = diff(`origin/main...${head}`);
    } catch {
      return null;
    }
  }
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * @param {string[]} args
 * @returns {{
 *   base: string,
 *   head: string,
 *   prBodyFile: string | null,
 *   evidenceFromCommits: boolean,
 *   classifyOnly: boolean,
 *   classifyFiles: string | null,
 *   prNumber: number | null,
 * }}
 */
function parseArgs(args) {
  let base = "origin/main";
  let head = "HEAD";
  /** @type {string | null} */
  let prBodyFile = null;
  let evidenceFromCommits = false;
  let classifyOnly = false;
  /** @type {string | null} */
  let classifyFiles = null;
  /** @type {number | null} */
  let prNumber = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--base" && args[i + 1]) {
      base = args[++i];
    } else if (arg === "--head" && args[i + 1]) {
      head = args[++i];
    } else if (arg === "--pr-body-file" && args[i + 1]) {
      prBodyFile = args[++i];
    } else if (arg === "--pr-number" && args[i + 1]) {
      const n = Number.parseInt(args[++i], 10);
      prNumber = Number.isFinite(n) ? n : null;
    } else if (arg === "--evidence-from-commits") {
      evidenceFromCommits = true;
    } else if (arg === "--classify") {
      classifyOnly = true;
    } else if (arg === "--files" && args[i + 1]) {
      classifyFiles = args[++i];
    }
  }

  return { base, head, prBodyFile, evidenceFromCommits, classifyOnly, classifyFiles, prNumber };
}

/**
 * Pure evidence resolver — priority: env body > PR body file > commit messages > empty.
 * @param {{
 *   envBody: string | null | undefined,
 *   prBodyFile: string | null,
 *   evidenceFromCommits: boolean,
 *   readFile: (path: string) => string,
 *   gitLog: () => string,
 * }} deps
 * @returns {string}
 */
export function resolveEvidence({ envBody, prBodyFile, evidenceFromCommits, readFile, gitLog }) {
  if (envBody != null) {
    return envBody;
  }
  if (prBodyFile) {
    return readFile(prBodyFile);
  }
  if (evidenceFromCommits) {
    return gitLog();
  }
  return "";
}

/**
 * Commit-message evidence with force-push safety: `base..head` (two-dot) for evidence
 * gathering; on failure (base not ancestor / unknown ref) WARN and fall back to
 * `origin/main..head`; never crash.
 * @param {string} base
 * @param {string} head
 * @returns {string}
 */
function getCommitEvidence(base, head) {
  /** @param {string} range */
  const log = (range) =>
    execFileSync("git", ["log", "--format=%B", range], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  try {
    return log(`${base}..${head}`);
  } catch {
    console.log(`WARN: git log ${base}..${head} failed — falling back to origin/main..${head}`);
    try {
      return log(`origin/main..${head}`);
    } catch {
      console.log(`WARN: git log origin/main..${head} also failed — evidence empty`);
      return "";
    }
  }
}

/**
 * @param {string} base
 * @param {string} head
 * @param {string | null} classifyFiles comma-separated paths
 * @returns {number}
 */
export function runClassifyTier(base, head, classifyFiles) {
  /** @type {string[]} */
  let filePaths;
  if (classifyFiles) {
    filePaths = classifyFiles
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    const changed = getChangedFiles(base, head);
    filePaths = changed ?? [];
  }

  let pkgHighRiskFlag = false;
  if (filePaths.includes("package.json")) {
    const basePkg = readPackageJsonAtRef(base);
    const headPkg = readPackageJsonAtRef(head);
    if (!basePkg || !headPkg) {
      pkgHighRiskFlag = true;
    } else {
      pkgHighRiskFlag = packageJsonHighRisk(basePkg, headPkg);
    }
  }

  const tier = classifyDiffTier(filePaths, { packageJsonHighRisk: pkgHighRiskFlag });
  console.log(`tier: ${tier}`);
  for (const file of [...filePaths].sort((a, b) => a.localeCompare(b))) {
    const tags = classifyPath(file);
    console.log(`  ${file} → ${tags.length ? tags.join(", ") : "(none)"}`);
  }
  return 0;
}

/**
 * @param {string} base
 * @param {string} head
 * @param {string} prBody
 * @param {{ prNumber?: number | null }} [runOptions]
 */
export function runGateCheck(base, head, prBody, runOptions = {}) {
  const changedFiles = getChangedFiles(base, head);
  if (changedFiles === null) {
    console.log("gate-check: FAIL — cannot resolve diff range (fail-up)");
    return 1;
  }
  /** @type {Map<string, string[]>} */
  const classification = new Map();

  for (const file of changedFiles) {
    const tags = classifyPath(file);
    classification.set(file, tags);
  }

  let hasHighRisk = [...classification.values()].some((tags) => tags.includes("high-risk"));
  const hasSubstantiveShip = [...classification.values()].some((tags) =>
    tags.includes("substantive-ship"),
  );

  if (changedFiles.includes("package.json")) {
    const basePkg = readPackageJsonAtRef(base);
    const headPkg = readPackageJsonAtRef(head);
    let pkgHighRisk = false;
    if (!basePkg || !headPkg) {
      const badRef = !basePkg ? base : head;
      console.log(`package.json unreadable at ${badRef} — fail-up`);
      pkgHighRisk = true;
    } else if (packageJsonHighRisk(basePkg, headPkg)) {
      pkgHighRisk = true;
    }
    if (pkgHighRisk) {
      hasHighRisk = true;
      const existing = classification.get("package.json") ?? [];
      if (!existing.includes("high-risk")) {
        classification.set("package.json", [...existing, "high-risk"]);
      }
    }
  }

  console.log("Classification:");
  if (classification.size === 0) {
    console.log("  (no changed files)");
  } else {
    for (const [file, tags] of [...classification.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      console.log(`  ${file} → ${tags.length ? tags.join(", ") : "(none)"}`);
    }
  }

  console.log(
    "Contract: this check verifies string PRESENCE only — it does not prove the Grok (or escalation) review ran (RC-3); forks can forge evidence lines.",
  );

  const needsSonnetBackup = changedFiles.some((file) => requiresSonnetBackup(file));

  if (hasSubstantiveShip) {
    console.log(
      "NOTE: product paths changed — D-94: no ship-verifier. HIGH needs security-gate-id + model:; MEDIUM and LOW need one Grok accuracy review of Composer code.",
    );
  }

  const authorAgentIds = extractAuthorAgentIds(
    prBody,
    process.env.GATE_PR_AUTHOR_AGENT ?? null,
  );

  const prNumber =
    runOptions.prNumber ??
    (process.env.GATE_PR_NUMBER != null && String(process.env.GATE_PR_NUMBER).trim() !== ""
      ? Number.parseInt(String(process.env.GATE_PR_NUMBER).trim(), 10)
      : null);
  const resolvedPrNumber = Number.isFinite(prNumber) ? prNumber : null;

  const evidence = checkEvidence(prBody, hasHighRisk, {
    requiresSonnetBackup: needsSonnetBackup,
    authorAgentIds,
    prNumber: resolvedPrNumber,
  });
  for (const warning of evidence.warnings) {
    console.log(`WARN: ${warning}`);
  }

  if (!hasHighRisk) {
    console.log("gate-check: PASS");
    return 0;
  }

  if (!evidence.pass) {
    for (const item of evidence.missing) {
      console.log(`MISSING: ${item}`);
    }
    console.log(`gate-check: FAIL — missing required evidence (${evidence.missing.join("; ")})`);
    return 1;
  }

  const headSha = resolveGitSha(head);
  const reviewedCommit = extractReviewedCommit(prBody);
  const listedPostReview = extractPostReviewCommits(prBody);
  const commitsAfter = resolveCommitsAfterReview(reviewedCommit, head);
  const reviewed = evaluateReviewedCommit({
    reviewedCommit,
    headSha,
    commitsAfter,
    listedPostReviewCommits: listedPostReview,
  });
  if (!reviewed.pass) {
    console.log(`MISSING: ${reviewed.reason ?? MISSING_REVIEWED_COMMIT_HINT}`);
    console.log(`gate-check: FAIL — reviewed-commit policy (${reviewed.reason ?? "invalid"})`);
    return 1;
  }

  console.log("gate-check: PASS");
  return 0;
}

function main() {
  if (process.env.GATE_SKIP === "1") {
    const where = process.env.CI ? "CI" : "local";
    console.log(`WARN: GATE_SKIP=1 ignored — gate-check always runs (${where})`);
  }

  const {
    base,
    head,
    prBodyFile,
    evidenceFromCommits,
    classifyOnly,
    classifyFiles,
    prNumber: cliPrNumber,
  } = parseArgs(process.argv.slice(2));

  if (classifyOnly) {
    process.exit(runClassifyTier(base, head, classifyFiles));
  }

  const prBody = resolveEvidence({
    envBody: process.env.GATE_PR_BODY ?? null,
    prBodyFile,
    evidenceFromCommits,
    readFile: (path) => readFileSync(path, "utf8"),
    gitLog: () => getCommitEvidence(base, head),
  });
  const envPr =
    process.env.GATE_PR_NUMBER != null && String(process.env.GATE_PR_NUMBER).trim() !== ""
      ? Number.parseInt(String(process.env.GATE_PR_NUMBER).trim(), 10)
      : null;
  const prNumber = cliPrNumber ?? (Number.isFinite(envPr) ? envPr : null);

  const code = runGateCheck(base, head, prBody, { prNumber });
  process.exit(code);
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  main();
}
