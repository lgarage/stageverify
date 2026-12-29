#!/usr/bin/env node
/**
 * Offline checks for isolated frontend test mode env validation (no Firebase, no dev server).
 */
import assert from "node:assert/strict";
import {
  getHttpCallableUrlForEnv,
  isIsolatedTestModeFromEnv,
  validateEmulatorHost,
  validateIsolatedTestBoot,
} from "../src/stageverifyIsolatedTest.ts";

const MISSING_HOST_MESSAGE =
  "Isolated test mode is on but VITE_STAGEVERIFY_EMULATOR_HOST is missing. " +
  "Set it to 127.0.0.1 on the dev PC or your PC LAN IP when testing from a phone on the same Wi‑Fi.";

function testBootValidation() {
  assert.equal(validateIsolatedTestBoot({}), null);
  assert.equal(
    validateIsolatedTestBoot({ VITE_STAGEVERIFY_ISOLATED_TEST: "1" }),
    MISSING_HOST_MESSAGE,
  );
  assert.equal(
    validateIsolatedTestBoot({
      VITE_STAGEVERIFY_ISOLATED_TEST: "1",
      VITE_STAGEVERIFY_EMULATOR_HOST: "192.168.1.50",
    }),
    null,
  );
  assert.match(
    validateIsolatedTestBoot({
      VITE_STAGEVERIFY_ISOLATED_TEST: "true",
      VITE_STAGEVERIFY_EMULATOR_HOST: "us-central1-stageverify-db.cloudfunctions.net",
    }) ?? "",
    /live Firebase hostname/,
  );
}

function testEmulatorHostValidation() {
  assert.equal(validateEmulatorHost(""), MISSING_HOST_MESSAGE);

  assert.match(validateEmulatorHost("not-an-ip") ?? "", /public hostname/);
  assert.match(validateEmulatorHost("999.999.1.1") ?? "", /valid IPv4/);
  assert.match(validateEmulatorHost("http://127.0.0.1") ?? "", /not a URL/);
  assert.match(validateEmulatorHost("127.0.0.1:5001") ?? "", /do not include a port/);

  assert.match(validateEmulatorHost("8.8.8.8") ?? "", /private\/LAN IPv4/);
  assert.match(validateEmulatorHost("1.1.1.1") ?? "", /private\/LAN IPv4/);
  assert.match(validateEmulatorHost("example.com") ?? "", /public hostname/);

  assert.match(
    validateEmulatorHost("stageverify-db.firebaseapp.com") ?? "",
    /live Firebase hostname/,
  );

  assert.equal(validateEmulatorHost("127.0.0.1"), null);
  assert.equal(validateEmulatorHost("localhost"), null);
  assert.equal(validateEmulatorHost("10.0.0.1"), null);
  assert.equal(validateEmulatorHost("172.16.0.1"), null);
  assert.equal(validateEmulatorHost("192.168.0.99"), null);
  assert.equal(validateEmulatorHost("169.254.1.1"), null);
}

function testCallableRouting() {
  const prodUrl = getHttpCallableUrlForEnv({}, "verifyVendorPin");
  assert.equal(
    prodUrl,
    "https://us-central1-stageverify-db.cloudfunctions.net/verifyVendorPin",
  );

  const emuUrl = getHttpCallableUrlForEnv(
    {
      VITE_STAGEVERIFY_ISOLATED_TEST: "1",
      VITE_STAGEVERIFY_EMULATOR_HOST: "127.0.0.1",
    },
    "resolveLocationScanPin",
  );
  assert.equal(
    emuUrl,
    "http://127.0.0.1:5001/demo-stageverify-isolated/us-central1/resolveLocationScanPin",
  );
  assert.ok(!emuUrl.includes("stageverify-db"));

  assert.throws(
    () =>
      getHttpCallableUrlForEnv(
        {
          VITE_STAGEVERIFY_ISOLATED_TEST: "1",
          VITE_STAGEVERIFY_EMULATOR_HOST: "8.8.8.8",
        },
        "verifyVendorPin",
      ),
    /refused/,
  );
}

function testFlagParsing() {
  assert.equal(isIsolatedTestModeFromEnv({ VITE_STAGEVERIFY_ISOLATED_TEST: "1" }), true);
  assert.equal(isIsolatedTestModeFromEnv({ VITE_STAGEVERIFY_ISOLATED_TEST: "true" }), true);
  assert.equal(isIsolatedTestModeFromEnv({}), false);
  assert.equal(isIsolatedTestModeFromEnv({ VITE_STAGEVERIFY_ISOLATED_TEST: "0" }), false);
}

testBootValidation();
testEmulatorHostValidation();
testCallableRouting();
testFlagParsing();
console.log("test-isolated-test-config: PASS");