#!/usr/bin/env node
/**
 * Offline checks: isolated iPhone workflow docs + demo QR bases + emulator LAN bind.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildEslTagQrUrl,
  joinBaseAndHash,
  PROD_APP_BASE,
  qrBaseUrlForEnv,
} from "../src/receiveQrUrls.ts";
import { getIsolatedInsecureOriginMessage } from "../src/stageverifyIsolatedTest.ts";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const ISOLATED_ENV = {
  MODE: "isolated-test",
  VITE_STAGEVERIFY_ISOLATED_TEST: "1",
  VITE_STAGEVERIFY_EMULATOR_HOST: "192.168.1.50",
};
const LAN_ORIGIN = "https://192.168.1.50:5173/stageverify";

function testDemoQrNeverUsesProductionInIsolatedMode() {
  const prodStyleUrl = buildEslTagQrUrl({
    deliveryId: "delivery-demo-vendor-1",
    options: { forPrint: true },
  });
  assert.ok(
    prodStyleUrl.startsWith(PROD_APP_BASE),
    "without isolated env, forPrint still targets gh-pages",
  );

  const isolatedBase = qrBaseUrlForEnv(ISOLATED_ENV, { forPrint: true }, LAN_ORIGIN);
  assert.equal(isolatedBase, LAN_ORIGIN);

  const vendorDemoQr = joinBaseAndHash(
    isolatedBase,
    "#/receive?id=delivery-demo-vendor-1",
  );
  assert.ok(!vendorDemoQr.includes("lgarage.github.io"));

  const pickupDemoQr = joinBaseAndHash(
    isolatedBase,
    "#/pickup?job=job-3&delivery=delivery-3",
  );
  assert.ok(!pickupDemoQr.includes("lgarage.github.io"));

  assert.equal(
    qrBaseUrlForEnv({ VITE_STAGEVERIFY_ISOLATED_TEST: "0" }, { forPrint: true }, LAN_ORIGIN),
    PROD_APP_BASE,
    "production forPrint stays on gh-pages",
  );
}

function testEmulatorScriptBindsLan() {
  const pkg = JSON.parse(readFileSync(`${REPO_ROOT}/package.json`, "utf8"));
  const script = pkg.scripts["emulators:isolated-test"] ?? "";
  assert.match(script, /--host\s+0\.0\.0\.0/, "emulators:isolated-test must bind LAN (--host 0.0.0.0)");
  assert.ok(!script.includes("stageverify-db"), "isolated emulators must not use live project id in script");
}

function testIsolatedWorkflowDocs() {
  const doc = readFileSync(`${REPO_ROOT}/docs/isolated-frontend-test-build.md`, "utf8");
  assert.match(doc, /https:\/\//i, "docs must describe HTTPS URLs for phone testing");
  assert.match(doc, /secure context/i, "docs must mention secure browser context");
  assert.match(doc, /STAGEVERIFY_ISOLATED_DEV_HTTPS/i, "docs must reference HTTPS env toggle");
  assert.match(doc, /\.certs-isolated-dev/i, "docs must reference local cert directory");
  assert.doesNotMatch(
    doc,
    /On the iPhone Safari, open:\s*\n\s*`http:\/\/192\.168/,
    "docs must not instruct plain HTTP iPhone open for LAN IP",
  );
}

function testInsecureOriginHelper() {
  assert.equal(typeof getIsolatedInsecureOriginMessage, "function");
}

testDemoQrNeverUsesProductionInIsolatedMode();
testEmulatorScriptBindsLan();
testIsolatedWorkflowDocs();
testInsecureOriginHelper();
console.log("test-isolated-iphone-workflow: PASS");