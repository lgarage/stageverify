#!/usr/bin/env node
/**
 * Smoke: isolated-test Vite preview + local emulators — proves boot and emulator callable URL surface.
 * Requires emulators already listening (auth 9099, firestore 8080, functions 5001).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const PREVIEW_PORT = 4173;
const EMULATOR_HOST = "127.0.0.1";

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

const child = spawn(
  "npm",
  ["run", "preview:isolated-test", "--", "--port", String(PREVIEW_PORT), "--strictPort"],
  {
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      VITE_STAGEVERIFY_ISOLATED_TEST: "1",
      VITE_STAGEVERIFY_EMULATOR_HOST: EMULATOR_HOST,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);

let previewLog = "";
child.stdout.on("data", (c) => {
  previewLog += c;
});
child.stderr.on("data", (c) => {
  previewLog += c;
});

try {
  const indexUrl = `http://${EMULATOR_HOST}:${PREVIEW_PORT}/stageverify/`;
  await waitForHttp(indexUrl);
  const html = await (await fetch(indexUrl)).text();
  assert.match(html, /stageverify/i);

  // Emulator Functions HTTP surface (unauth probe — expect 4xx, not prod host)
  const callableProbe = `http://${EMULATOR_HOST}:5001/demo-stageverify-isolated/us-central1/verifyVendorPin`;
  const cfRes = await fetch(callableProbe, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: {} }),
  });
  assert.ok(
    cfRes.status >= 400 && cfRes.status < 600,
    `expected emulator callable error status, got ${cfRes.status}`,
  );
  const body = await cfRes.text();
  assert.ok(!body.includes("cloudfunctions.net"), "callable probe must not hit production");

  // Built bundle should reference isolated project, not stageverify-db in emulator wiring
  const assetsMatch = html.match(/\/stageverify\/assets\/index-[^"]+\.js/);
  assert.ok(assetsMatch, "index script href");
  const jsUrl = `http://${EMULATOR_HOST}:${PREVIEW_PORT}${assetsMatch[0]}`;
  const js = await (await fetch(jsUrl)).text();
  assert.ok(js.includes("demo-stageverify-isolated"), "bundle uses isolated project id");
  assert.ok(!js.includes("us-central1-stageverify-db.cloudfunctions.net"), "no prod CF host in bundle");

  console.log("smoke-isolated-test-server: PASS");
  console.log(`  index: ${indexUrl}`);
  console.log(`  callable probe: ${callableProbe} → HTTP ${cfRes.status}`);
} finally {
  child.kill("SIGTERM");
  await sleep(300);
  if (previewLog.includes("error") && !previewLog.includes("PASS")) {
    // keep log available on failure
    process.stderr.write(previewLog.slice(-2000));
  }
}