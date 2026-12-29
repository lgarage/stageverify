#!/usr/bin/env node
/**
 * Offline checks for isolated frontend test mode env validation (no Firebase, no dev server).
 */
import assert from "node:assert/strict";
import {
  getHttpCallableUrlForEnv,
  isIsolatedTestModeFromEnv,
  validateIsolatedTestBoot,
} from "../src/stageverifyIsolatedTest.ts";

function testBootValidation() {
  assert.equal(validateIsolatedTestBoot({}), null);
  assert.equal(
    validateIsolatedTestBoot({ VITE_STAGEVERIFY_ISOLATED_TEST: "1" }),
    expectMissingHost(),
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
    /refused/,
  );
}

function expectMissingHost() {
  return validateIsolatedTestBoot({ VITE_STAGEVERIFY_ISOLATED_TEST: "1" });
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
}

function testFlagParsing() {
  assert.equal(isIsolatedTestModeFromEnv({ VITE_STAGEVERIFY_ISOLATED_TEST: "1" }), true);
  assert.equal(isIsolatedTestModeFromEnv({ VITE_STAGEVERIFY_ISOLATED_TEST: "true" }), true);
  assert.equal(isIsolatedTestModeFromEnv({}), false);
  assert.equal(isIsolatedTestModeFromEnv({ VITE_STAGEVERIFY_ISOLATED_TEST: "0" }), false);
}

testBootValidation();
testCallableRouting();
testFlagParsing();
console.log("test-isolated-test-config: PASS");