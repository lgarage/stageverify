#!/usr/bin/env node
/**
 * Smoke: isolated-test preview + local emulators (demo-stageverify-isolated project).
 * Requires: npm run emulators:isolated-test (or equivalent) already listening.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PREVIEW_PORT = 4173;
const EMULATOR_HOST = "127.0.0.1";
const ISOLATED_PROJECT = "demo-stageverify-isolated";

async function waitForHttp(url, attempts = 40, delayMs = 500) {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (res.ok || res.status === 404) return res;
    } catch {
      // retry
    }
    await sleep(delayMs);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const child = spawn("npm", ["run", "preview:isolated-test", "--", "--port", String(PREVIEW_PORT), "--strictPort"], {
  cwd: new URL("..", import.meta.url).pathname,
  env: {
    ...process.env,
    VITE_STAGEVERIFY_ISOLATED_TEST: "1",
    VITE_STAGEVERIFY_EMULATOR_HOST: EMULATOR_HOST,
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let previewLog = "";
child.stdout.on("data", (c) => {
  previewLog += c;
});
child.stderr.on("data", (c) => {
  previewLog += c;
});

try {
  const builtIndex = readFileSync(`${REPO_ROOT}/dist-isolated/index.html`, "utf8");
  assert.ok(
    !builtIndex.includes("cloudfunctions.net"),
    "dist-isolated/index.html must not include production CF warmup",
  );

  const indexUrl = `http://${EMULATOR_HOST}:${PREVIEW_PORT}/stageverify/`;
  await waitForHttp(indexUrl);
  const html = await (await fetch(indexUrl)).text();
  assert.match(html, /stageverify/i);

  const callableProbe = `http://${EMULATOR_HOST}:5001/${ISOLATED_PROJECT}/us-central1/verifyVendorPin`;
  const cfRes = await fetch(callableProbe, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: {} }),
  });
  assert.notEqual(
    cfRes.status,
    404,
    "callable probe must hit Functions emulator for demo-stageverify-isolated (start npm run emulators:isolated-test)",
  );
  assert.ok(cfRes.status >= 400 && cfRes.status < 600, `expected emulator error, got ${cfRes.status}`);

  const assetsMatch = html.match(/\/stageverify\/assets\/index-[^"]+\.js/);
  assert.ok(assetsMatch, "index script href");
  const jsUrl = `http://${EMULATOR_HOST}:${PREVIEW_PORT}${assetsMatch[0]}`;
  const js = await (await fetch(jsUrl)).text();
  assert.ok(js.includes(ISOLATED_PROJECT), "bundle uses isolated project id");
  assert.ok(js.includes("isolated-test"), "bundle built with Vite isolated-test mode");
  assert.ok(js.includes("fake-isolated-test-api-key"), "bundle uses isolated Firebase config");

  console.log("smoke-isolated-test-server: PASS");
  console.log(`  index: ${indexUrl}`);
  console.log(`  callable probe: ${callableProbe} → HTTP ${cfRes.status}`);
} finally {
  child.kill("SIGTERM");
  await sleep(300);
  if (previewLog.includes("error") && !previewLog.includes("PASS")) {
    process.stderr.write(previewLog.slice(-2000));
  }
}