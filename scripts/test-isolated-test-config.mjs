#!/usr/bin/env node
/**
 * Offline checks for isolated frontend test mode env validation (no Firebase, no dev server).
 */
import assert from "node:assert/strict";
import {
  formatEmulatorHostForHttpUrl,
  getHttpCallableUrlForEnv,
  isIsolatedTestModeFromEnv,
  validateEmulatorHost,
  validateIsolatedTestBoot,
  validateIsolatedViteModePairing,
  isStrictPrivateLanIpv4,
  validateStrictPrivateLanIpv4Bind,
} from "../src/stageverifyIsolatedTestCore.ts";

const MISSING_HOST_MESSAGE =
  "Isolated test mode is on but VITE_STAGEVERIFY_EMULATOR_HOST is missing. " +
  "Set it to 127.0.0.1 on the dev PC or your PC LAN IP when testing from a phone on the same Wi‑Fi.";

const ISOLATED_ENV = {
  MODE: "isolated-test",
  VITE_STAGEVERIFY_ISOLATED_TEST: "1",
};

function testBootValidation() {
  assert.equal(validateIsolatedTestBoot({}), null);
  assert.equal(
    validateIsolatedTestBoot({ ...ISOLATED_ENV, VITE_STAGEVERIFY_EMULATOR_HOST: undefined }),
    MISSING_HOST_MESSAGE,
  );
  assert.match(
    validateIsolatedTestBoot({
      ...ISOLATED_ENV,
      VITE_STAGEVERIFY_EMULATOR_HOST: "192.168.1.50",
    }) ?? "",
    /VITE_STAGEVERIFY_EMULATOR_HTTPS/i,
  );
  assert.equal(
    validateIsolatedTestBoot({
      ...ISOLATED_ENV,
      VITE_STAGEVERIFY_EMULATOR_HOST: "192.168.1.50",
      VITE_STAGEVERIFY_EMULATOR_HTTPS: "1",
    }),
    null,
  );
  assert.match(
    validateIsolatedTestBoot({
      ...ISOLATED_ENV,
      VITE_STAGEVERIFY_EMULATOR_HOST: "us-central1-stageverify-db.cloudfunctions.net",
    }) ?? "",
    /live Firebase hostname/,
  );
}

function testVitePairing() {
  assert.match(
    validateIsolatedViteModePairing({ MODE: "isolated-test", VITE_STAGEVERIFY_ISOLATED_TEST: "0" }) ?? "",
    /requires VITE_STAGEVERIFY_ISOLATED_TEST/,
  );
  assert.match(
    validateIsolatedViteModePairing({ MODE: "production", VITE_STAGEVERIFY_ISOLATED_TEST: "1" }) ?? "",
    /not built with/,
  );
  assert.equal(
    validateIsolatedViteModePairing({ MODE: "isolated-test", VITE_STAGEVERIFY_ISOLATED_TEST: "1" }),
    null,
  );
}

function testEmulatorHostValidation() {
  assert.equal(validateEmulatorHost(""), MISSING_HOST_MESSAGE);

  assert.match(validateEmulatorHost("not-an-ip") ?? "", /public hostname/);
  assert.match(validateEmulatorHost("999.999.1.1") ?? "", /valid IPv4/);
  assert.match(validateEmulatorHost("http://127.0.0.1") ?? "", /not a URL/);
  assert.match(validateEmulatorHost("127.0.0.1:5001") ?? "", /do not include a port/);
  assert.match(validateEmulatorHost("010.0.0.1") ?? "", /valid IPv4|private\/LAN/);
  assert.match(validateEmulatorHost("fd:@example%2Ecom") ?? "", /malformed/);

  assert.match(validateEmulatorHost("8.8.8.8") ?? "", /private\/LAN IPv4/);
  assert.match(validateEmulatorHost("1.1.1.1") ?? "", /private\/LAN IPv4/);
  assert.match(validateEmulatorHost("example.com") ?? "", /public hostname/);
  assert.match(validateEmulatorHost("fcevil:1") ?? "", /public hostname/);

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
  assert.equal(validateEmulatorHost("::1"), null);
  assert.equal(validateEmulatorHost("[fd00::1]"), null);
}

function testCallableRouting() {
  const prodUrl = getHttpCallableUrlForEnv({}, "verifyVendorPin");
  assert.equal(
    prodUrl,
    "https://us-central1-stageverify-db.cloudfunctions.net/verifyVendorPin",
  );

  const emuUrl = getHttpCallableUrlForEnv(
    {
      ...ISOLATED_ENV,
      VITE_STAGEVERIFY_EMULATOR_HOST: "127.0.0.1",
    },
    "resolveLocationScanPin",
  );
  assert.equal(
    emuUrl,
    "http://127.0.0.1:5001/demo-stageverify-isolated/us-central1/resolveLocationScanPin",
  );

  const emuHttps = getHttpCallableUrlForEnv(
    {
      ...ISOLATED_ENV,
      VITE_STAGEVERIFY_EMULATOR_HOST: "10.0.0.5",
      VITE_STAGEVERIFY_EMULATOR_HTTPS: "1",
    },
    "verifyVendorPin",
  );
  assert.equal(
    emuHttps,
    "https://10.0.0.5:5001/demo-stageverify-isolated/us-central1/verifyVendorPin",
  );
  assert.ok(!emuUrl.includes("stageverify-db"));

  const emuIpv6 = getHttpCallableUrlForEnv(
    {
      ...ISOLATED_ENV,
      VITE_STAGEVERIFY_EMULATOR_HOST: "::1",
    },
    "verifyVendorPin",
  );
  assert.equal(
    emuIpv6,
    "http://[::1]:5001/demo-stageverify-isolated/us-central1/verifyVendorPin",
  );
  assert.equal(formatEmulatorHostForHttpUrl("::1"), "[::1]");

  assert.throws(
    () =>
      getHttpCallableUrlForEnv(
        {
          ...ISOLATED_ENV,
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

function testStrictPrivateLanIpv4() {
  assert.equal(isStrictPrivateLanIpv4("192.168.1.50"), true);
  assert.equal(isStrictPrivateLanIpv4("10.0.0.1"), true);
  assert.equal(isStrictPrivateLanIpv4("172.16.0.1"), true);
  assert.equal(isStrictPrivateLanIpv4("127.0.0.1"), false);
  assert.equal(isStrictPrivateLanIpv4("169.254.1.1"), false);
  assert.equal(isStrictPrivateLanIpv4("8.8.8.8"), false);
  assert.equal(isStrictPrivateLanIpv4("::1"), false);
  assert.match(validateStrictPrivateLanIpv4Bind("127.0.0.1") ?? "", /RFC1918/);
  assert.match(validateStrictPrivateLanIpv4Bind("fd00::1") ?? "", /IPv6/);
  assert.equal(validateStrictPrivateLanIpv4Bind("192.168.0.99"), null);
}

testBootValidation();
testVitePairing();
testEmulatorHostValidation();
testCallableRouting();
testFlagParsing();
testStrictPrivateLanIpv4();
console.log("test-isolated-test-config: PASS");