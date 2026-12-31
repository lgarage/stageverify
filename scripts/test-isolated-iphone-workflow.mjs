#!/usr/bin/env node
/**
 * Offline checks: isolated iPhone workflow docs + demo QR builders + loopback emulators + TLS proxy.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildEslTagQrUrlForEnv,
  buildPickupPortalUrlForEnv,
  PROD_APP_BASE,
  qrBaseUrlForEnv,
} from "../src/receiveQrUrls.ts";
import {
  getAuthEmulatorUrlForEnv,
  getHttpCallableUrlForEnv,
  PRODUCTION_FIREBASE_PROJECT_ID,
  validateIsolatedTestBoot,
} from "../src/stageverifyIsolatedTestCore.ts";
import { getIsolatedInsecureOriginMessage } from "../src/stageverifyIsolatedTest.ts";
import {
  isAllowedIsolatedProxyHost,
  isAllowedIsolatedProxyTlsSni,
} from "./isolated-emulator-tls-proxy.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const ISOLATED_ENV = {
  MODE: "isolated-test",
  VITE_STAGEVERIFY_ISOLATED_TEST: "1",
  VITE_STAGEVERIFY_EMULATOR_HOST: "192.168.1.50",
  VITE_STAGEVERIFY_EMULATOR_HTTPS: "1",
};
const LAN_ORIGIN = "https://192.168.1.50:5173/stageverify";

function testDemoQrUsesProductionBuilders() {
  const prodStyleUrl = buildEslTagQrUrlForEnv(
    { VITE_STAGEVERIFY_ISOLATED_TEST: "0" },
    {
      deliveryId: "delivery-demo-vendor-1",
      options: { forPrint: true },
    },
    LAN_ORIGIN,
  );
  assert.ok(
    prodStyleUrl.startsWith(PROD_APP_BASE),
    "without isolated env, forPrint still targets gh-pages",
  );

  const vendorDemoQr = buildEslTagQrUrlForEnv(
    ISOLATED_ENV,
    { deliveryId: "delivery-demo-vendor-1" },
    LAN_ORIGIN,
  );
  assert.ok(vendorDemoQr.startsWith(LAN_ORIGIN));
  assert.ok(!vendorDemoQr.includes("lgarage.github.io"));

  const pickupDemoQr = buildPickupPortalUrlForEnv(
    ISOLATED_ENV,
    "job-3",
    "delivery-3",
    undefined,
    LAN_ORIGIN,
  );
  assert.ok(pickupDemoQr.startsWith(LAN_ORIGIN));
  assert.ok(!pickupDemoQr.includes("lgarage.github.io"));

  assert.equal(
    qrBaseUrlForEnv({ VITE_STAGEVERIFY_ISOLATED_TEST: "0" }, { forPrint: true }, LAN_ORIGIN),
    PROD_APP_BASE,
    "production forPrint stays on gh-pages",
  );
}

function testIsolatedQrFailsClosedWithoutOrigin() {
  assert.throws(
    () => buildEslTagQrUrlForEnv(ISOLATED_ENV, { deliveryId: "x" }),
    /cannot build QR URLs without the current app origin/i,
  );
}

function testLanBootRequiresTlsFlag() {
  assert.match(
    validateIsolatedTestBoot({
      MODE: "isolated-test",
      VITE_STAGEVERIFY_ISOLATED_TEST: "1",
      VITE_STAGEVERIFY_EMULATOR_HOST: "192.168.1.50",
    }) ?? "",
    /VITE_STAGEVERIFY_EMULATOR_HTTPS/i,
  );
  assert.equal(
    validateIsolatedTestBoot(ISOLATED_ENV),
    null,
    "LAN host with HTTPS flag passes boot validation",
  );
}

function testEmulatorRoutingUsesHttpsWhenConfigured() {
  assert.equal(
    getHttpCallableUrlForEnv(ISOLATED_ENV, "verifyVendorPin"),
    "https://192.168.1.50:5001/demo-stageverify-isolated/us-central1/verifyVendorPin",
  );
  assert.equal(
    getAuthEmulatorUrlForEnv(ISOLATED_ENV),
    "https://192.168.1.50:9099",
  );
  const pcHttp = getHttpCallableUrlForEnv(
    {
      MODE: "isolated-test",
      VITE_STAGEVERIFY_ISOLATED_TEST: "1",
      VITE_STAGEVERIFY_EMULATOR_HOST: "127.0.0.1",
    },
    "verifyVendorPin",
  );
  assert.ok(pcHttp.startsWith("http://127.0.0.1:5001/"));
}

function testEmulatorScriptLoopbackOnly() {
  const pkg = JSON.parse(readFileSync(`${REPO_ROOT}/package.json`, "utf8"));
  const script = pkg.scripts["emulators:isolated-test"] ?? "";
  assert.doesNotMatch(
    script,
    /--host\b/,
    "firebase-tools v16 has no emulators:start --host; use firebase.json host + TLS proxy",
  );
  assert.match(
    readFileSync(`${REPO_ROOT}/firebase.json`, "utf8"),
    /"host":\s*"127\.0\.0\.1"/,
    "emulators bind loopback in firebase.json",
  );
  assert.ok(pkg.scripts["proxy:isolated-emulators"], "TLS LAN proxy script exists");
}

function testIsolatedWorkflowDocs() {
  const doc = readFileSync(`${REPO_ROOT}/docs/isolated-frontend-test-build.md`, "utf8");
  assert.match(doc, /proxy:isolated-emulators/i, "docs must describe TLS emulator proxy");
  assert.match(doc, /secure context/i, "docs must mention secure browser context");
  assert.match(doc, /STAGEVERIFY_ISOLATED_DEV_HTTPS/i, "docs must reference HTTPS env toggle");
  assert.match(doc, /VITE_STAGEVERIFY_EMULATOR_HTTPS/i, "docs must reference emulator HTTPS flag");
  assert.match(doc, /\.certs-isolated-dev/i, "docs must reference local cert directory");
  assert.match(doc, /rootCA-key\.pem/i, "docs must warn never to transfer mkcert private key");
  assert.match(doc, /Certificate Trust Settings/i, "docs must describe removing trust on iPhone");
  assert.doesNotMatch(
    doc,
    /On the iPhone Safari, open:\s*\n\s*`http:\/\/192\.168/,
    "docs must not instruct plain HTTP iPhone open for LAN IP",
  );
  assert.doesNotMatch(doc, /--host\s+0\.0\.0\.0/, "docs must not reference invalid --host flag");
}

function testInsecureOriginHelper() {
  assert.equal(typeof getIsolatedInsecureOriginMessage, "function");
}

function testTlsProxyHostValidation() {
  assert.equal(isAllowedIsolatedProxyHost("192.168.1.50:9099", "192.168.1.50", 9099), true);
  assert.equal(isAllowedIsolatedProxyHost("10.0.0.1:5001", "10.0.0.1", 5001), true);
  assert.equal(isAllowedIsolatedProxyHost("evil.example:9099", "192.168.1.50", 9099), false);
  assert.equal(isAllowedIsolatedProxyHost(undefined, "192.168.1.50", 9099), false);
  assert.equal(
    isAllowedIsolatedProxyHost("192.168.1.50:9099, evil.example", "192.168.1.50", 9099),
    false,
    "comma-delimited Host must be rejected",
  );
  assert.equal(isAllowedIsolatedProxyTlsSni("192.168.1.50", "192.168.1.50"), true);
  assert.equal(isAllowedIsolatedProxyTlsSni("192.168.1.50", undefined), true);
  assert.equal(isAllowedIsolatedProxyTlsSni("192.168.1.50", false), true, "Node may report absent SNI as false");
  assert.equal(isAllowedIsolatedProxyTlsSni("192.168.1.50", "attacker.local"), false);
}

function testIsolatedCallableNeverProductionProject() {
  const url = getHttpCallableUrlForEnv(ISOLATED_ENV, "verifyVendorPin");
  assert.ok(!url.includes(PRODUCTION_FIREBASE_PROJECT_ID));
  assert.ok(!url.includes("cloudfunctions.net"));
}

testDemoQrUsesProductionBuilders();
testIsolatedQrFailsClosedWithoutOrigin();
testLanBootRequiresTlsFlag();
testEmulatorRoutingUsesHttpsWhenConfigured();
testEmulatorScriptLoopbackOnly();
testIsolatedWorkflowDocs();
testInsecureOriginHelper();
testTlsProxyHostValidation();
testIsolatedCallableNeverProductionProject();
console.log("test-isolated-iphone-workflow: PASS");