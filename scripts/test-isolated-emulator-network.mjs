#!/usr/bin/env node
/**
 * Integration: loopback Firebase emulators + shipped TLS proxy → HTTPS Firebase SDK clients.
 * Proves Auth / Firestore / Functions never target live stageverify-db.
 *
 * Requires: npm run build:functions, certs in .certs-isolated-dev (or auto openssl for this test).
 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import https from "node:https";
import tls from "node:tls";
import { createHash } from "node:crypto";
import { readFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { initializeApp, deleteApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInAnonymously } from "firebase/auth";
import { doc, getDoc, initializeFirestore } from "firebase/firestore/lite";
import { getFunctions, httpsCallableFromURL } from "firebase/functions";
import {
  EMULATOR_PORTS,
  ISOLATED_TEST_PROJECT_ID,
  PRODUCTION_FIREBASE_PROJECT_ID,
  getAuthEmulatorUrlForEnv,
  getHttpCallableUrlForEnv,
  isolatedTestFirebaseConfig,
  validateEmulatorHost,
} from "../src/stageverifyIsolatedTestCore.ts";
import { connectIsolatedFunctionsEmulator } from "../src/isolatedEmulatorConnect.ts";
import {
  isAllowedIsolatedProxyHost,
  isAllowedIsolatedProxyTlsSni,
} from "./isolated-emulator-tls-proxy.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CERT_DIR = join(REPO_ROOT, ".certs-isolated-dev");
const PROXY_SCRIPT = join(REPO_ROOT, "scripts/isolated-emulator-tls-proxy.mjs");
const LOOPBACK = "127.0.0.1";

const ISOLATED_ENV = {
  MODE: "isolated-test",
  VITE_STAGEVERIFY_ISOLATED_TEST: "1",
  VITE_STAGEVERIFY_EMULATOR_HTTPS: "1",
};

function detectPrivateLanIpForTest() {
  const fromEnv = (process.env.STAGEVERIFY_ISOLATED_NETWORK_TEST_IP ?? "").trim();
  const candidates = fromEnv
    ? [fromEnv]
    : String(execFileSync("hostname", ["-I"], { encoding: "utf8" })).trim().split(/\s+/);
  for (const ip of candidates) {
    if (!ip || ip.startsWith("127.")) continue;
    if (validateEmulatorHost(ip) === null) {
      return ip;
    }
  }
  return null;
}

function sha256File(path) {
  if (!existsSync(path)) return null;
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function snapshotDevCertHashes() {
  return {
    key: sha256File(join(CERT_DIR, "key.pem")),
    cert: sha256File(join(CERT_DIR, "cert.pem")),
  };
}

function assertDevCertHashesUnchanged(before) {
  const after = snapshotDevCertHashes();
  assert.equal(after.key, before.key, ".certs-isolated-dev/key.pem must be unchanged by network test");
  assert.equal(after.cert, before.cert, ".certs-isolated-dev/cert.pem must be unchanged by network test");
}

function ensureTestCerts(cnHost) {
  const testCertDir = mkdtempSync(join(tmpdir(), "sv-isolated-net-certs-"));
  const keyPath = join(testCertDir, "key.pem");
  const certPath = join(testCertDir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "1",
      "-nodes",
      "-subj",
      `/CN=${cnHost}`,
      "-addext",
      `subjectAltName=IP:${cnHost}`,
    ],
    { stdio: "ignore" },
  );
  return {
    cert: readFileSync(certPath),
    certPath,
    testCertDir,
  };
}

function createTrustedHttpsAgent(certPem) {
  return new https.Agent({
    ca: [certPem],
    rejectUnauthorized: true,
  });
}

function httpsRequest(
  url,
  agent,
  { method = "GET", headers = {}, body, servername, checkServerIdentity } = {},
) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const tlsOptions = {
      hostname: parsed.hostname,
      port: parsed.port,
      servername: servername ?? parsed.hostname,
      path: parsed.pathname + parsed.search,
      method,
      headers,
      agent,
    };
    if (checkServerIdentity) {
      tlsOptions.checkServerIdentity = checkServerIdentity;
    }
    const req = https.request(
      tlsOptions,
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function probeTcp(host, port) {
  try {
    const res = await fetch(`http://${host}:${port}/`, {
      signal: AbortSignal.timeout(800),
    });
    return res.status;
  } catch {
    return null;
  }
}

async function waitForEmulators() {
  for (let i = 0; i < 60; i++) {
    const auth = await probeTcp(LOOPBACK, EMULATOR_PORTS.auth);
    const fs = await probeTcp(LOOPBACK, EMULATOR_PORTS.firestore);
    const fn = await probeTcp(LOOPBACK, EMULATOR_PORTS.functions);
    if (auth != null && fs != null && fn != null) {
      return;
    }
    await sleep(1000);
  }
  throw new Error(
    "Emulators not listening on 127.0.0.1 — start `npm run emulators:isolated-test` after `npm run build:functions`.",
  );
}

/** Loopback POST must reach verifyVendorPin for the isolated project (not mere TCP listen). */
async function waitForIsolatedVerifyVendorPinCallable() {
  const url = `http://${LOOPBACK}:${EMULATOR_PORTS.functions}/${ISOLATED_TEST_PROJECT_ID}/us-central1/verifyVendorPin`;
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: { pin: "1234" } }),
        signal: AbortSignal.timeout(2500),
      });
      if (res.status === 404) {
        await sleep(1000);
        continue;
      }
      const json = await res.json().catch(() => null);
      if (res.status === 400 && json?.error?.status === "INVALID_ARGUMENT") {
        return;
      }
    } catch {
      // emulator still booting
    }
    await sleep(1000);
  }
  throw new Error(
    `Functions emulator on ${LOOPBACK}:${EMULATOR_PORTS.functions} never served ` +
      `${ISOLATED_TEST_PROJECT_ID}/us-central1/verifyVendorPin with invalid-argument semantics. ` +
      "Stop emulators bound to another Firebase project and use `npm run emulators:isolated-test`, " +
      "or let this test spawn isolated emulators after `npm run build:functions`.",
  );
}

async function waitForHttpsProxy(lanIp, port, agent, timeoutMs = 20000) {
  const url = `https://${lanIp}:${port}/`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await httpsRequest(url, agent);
      return;
    } catch {
      await sleep(400);
    }
  }
  throw new Error(`TLS proxy not listening on https://${lanIp}:${port}/`);
}

function spawnShippedTlsProxy(lanIp, testCertDir) {
  const child = spawn(process.execPath, [PROXY_SCRIPT], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      STAGEVERIFY_ISOLATED_LAN_BIND: lanIp,
      STAGEVERIFY_ISOLATED_PROXY_CERT_DIR: testCertDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return child;
}

function assertNoProductionLeak(url) {
  assert.ok(!url.includes(PRODUCTION_FIREBASE_PROJECT_ID), `production project leak: ${url}`);
  assert.ok(!url.includes("googleapis.com"), `googleapis leak: ${url}`);
}

function testProxyHostPolicy(lanIp) {
  assert.equal(isAllowedIsolatedProxyHost(`${lanIp}:9099`, lanIp, 9099), true);
  assert.equal(isAllowedIsolatedProxyHost("evil.example:9099", lanIp, 9099), false);
  assert.equal(isAllowedIsolatedProxyHost("", lanIp, 9099), false);
  assert.equal(isAllowedIsolatedProxyHost(`[::1]:${EMULATOR_PORTS.auth}`, lanIp, EMULATOR_PORTS.auth), false);
  assert.equal(
    isAllowedIsolatedProxyHost(`${lanIp}:9099, evil.example`, lanIp, EMULATOR_PORTS.auth),
    false,
  );
  assert.equal(isAllowedIsolatedProxyTlsSni(lanIp, lanIp), true);
  assert.equal(isAllowedIsolatedProxyTlsSni(lanIp, undefined), true);
  assert.equal(isAllowedIsolatedProxyTlsSni(lanIp, "attacker.local"), false);
}

async function testProxyUpgradeHostRejected(lanIp, certPem) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host: lanIp,
        port: EMULATOR_PORTS.auth,
        servername: lanIp,
        ca: [certPem],
        rejectUnauthorized: true,
        checkServerIdentity: (_host, cert) => {
          void _host;
          void cert;
          return undefined;
        },
        timeout: 5000,
      },
      () => {
        socket.write(
          [
            `GET / HTTP/1.1`,
            `Host: attacker.local:${EMULATOR_PORTS.auth}`,
            `Connection: Upgrade`,
            `Upgrade: websocket`,
            `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==`,
            `Sec-WebSocket-Version: 13`,
            ``,
            ``,
          ].join("\r\n"),
        );
      },
    );
    let data = "";
    socket.setTimeout(5000);
    socket.on("data", (chunk) => {
      data += chunk.toString("utf8");
    });
    socket.on("timeout", () => {
      socket.destroy();
      if (data.includes("421")) {
        resolve();
      } else {
        reject(new Error(`expected 421 on upgrade with foreign Host; got: ${data.slice(0, 200)}`));
      }
    });
    socket.on("end", () => {
      if (data.includes("421")) {
        resolve();
      } else {
        reject(new Error(`expected 421 on upgrade with foreign Host; got: ${data.slice(0, 200)}`));
      }
    });
    socket.on("error", reject);
  });
}

async function assertFirestoreSdkViaTlsProxy(app, lanIp) {
  const db = initializeFirestore(app, {
    host: `${lanIp}:${EMULATOR_PORTS.firestore}`,
    ssl: true,
  });
  const ref = doc(db, "stagingLocations", "isolated-emulator-network_probe_missing");
  const snap = await getDoc(ref);
  assert.equal(snap.exists(), false, "firestore lite SDK read via TLS proxy (public rules path)");
  assertNoProductionLeak(
    `https://${lanIp}:${EMULATOR_PORTS.firestore}/v1/projects/${ISOLATED_TEST_PROJECT_ID}/`,
  );
}

function sdkProbeChildEnv(certPath) {
  const env = { ...process.env };
  for (const key of [
    "FIREBASE_AUTH_EMULATOR_HOST",
    "FIRESTORE_EMULATOR_HOST",
    "FIREBASE_FUNCTIONS_EMULATOR_HOST",
    "FIREBASE_FIRESTORE_EMULATOR_ADDRESS",
    "NODE_EXTRA_CA_CERTS",
  ]) {
    delete env[key];
  }
  env.NODE_EXTRA_CA_CERTS = certPath;
  env.JAVA_HOME = process.env.JAVA_HOME ?? "/usr/lib/jvm/java-25-openjdk-amd64";
  return env;
}

async function runSdkProbeSubprocess(lanIp, certPath) {
  const scriptPath = fileURLToPath(import.meta.url);
  const exitCode = await new Promise((resolve) => {
    const child = spawn(
      "npx",
      ["tsx", scriptPath, "--sdk-probe", lanIp],
      {
        cwd: REPO_ROOT,
        stdio: "inherit",
        env: sdkProbeChildEnv(certPath),
      },
    );
    child.on("exit", (code) => resolve(code ?? 1));
  });
  assert.equal(exitCode, 0, "Firebase SDK probe subprocess failed");
}

async function runSdkOverTlsProxy(lanIp, env) {
  const app = initializeApp(isolatedTestFirebaseConfig, `isolated-net-${Date.now()}`);
  try {
    const auth = getAuth(app);
    connectAuthEmulator(auth, getAuthEmulatorUrlForEnv(env), { disableWarnings: true });
    const cred = await signInAnonymously(auth);
    assert.ok(cred.user.uid, "auth anonymous sign-in via TLS proxy");

    await assertFirestoreSdkViaTlsProxy(app, lanIp);

    const functions = getFunctions(app, "us-central1");
    connectIsolatedFunctionsEmulator(functions, lanIp, EMULATOR_PORTS.functions, env);
    const callableUrl = getHttpCallableUrlForEnv(env, "verifyVendorPin");
    assert.ok(
      callableUrl.includes(ISOLATED_TEST_PROJECT_ID),
      `callable URL must target isolated project, not production: ${callableUrl}`,
    );
    const call = httpsCallableFromURL(functions, callableUrl);
    let fnErr = null;
    try {
      await call({ pin: "1234" });
    } catch (err) {
      fnErr = err;
    }
    assert.ok(fnErr, "verifyVendorPin without deliveryId must reject via emulator callable");
    assert.equal(
      fnErr?.code,
      "functions/invalid-argument",
      `expected semantic invalid-argument from emulator, not transport failure: ${fnErr?.code ?? fnErr}`,
    );
    assert.match(String(fnErr?.message ?? ""), /Invalid code/i);
    assertNoProductionLeak(String(fnErr?.message ?? fnErr));
  } finally {
    await deleteApp(app);
  }
}

async function runNetworkProbes(lanIp, certPem, certPath, testCertDir) {
  const agent = createTrustedHttpsAgent(certPem);
  process.env.NODE_EXTRA_CA_CERTS = certPath;
  const env = {
    ...ISOLATED_ENV,
    VITE_STAGEVERIFY_EMULATOR_HOST: lanIp,
  };

  const proxyChild = spawnShippedTlsProxy(lanIp, testCertDir);
  let proxyLog = "";
  proxyChild.stderr?.on("data", (chunk) => {
    proxyLog += chunk.toString("utf8");
  });
  try {
    await waitForHttpsProxy(lanIp, EMULATOR_PORTS.auth, agent);

    const authUrl = `https://${lanIp}:${EMULATOR_PORTS.auth}/`;
    const authRes = await httpsRequest(authUrl, agent);
    assertNoProductionLeak(authUrl);
    assert.ok(authRes.status >= 200 && authRes.status < 600, `auth via shipped TLS proxy: ${authRes.status}`);

    const badHostRes = await httpsRequest(authUrl, agent, {
      headers: { Host: "attacker.local" },
      servername: lanIp,
    });
    assert.equal(badHostRes.status, 421, "shipped proxy must reject foreign Host header");

    const commaHostRes = await httpsRequest(authUrl, agent, {
      headers: { Host: `${lanIp}:${EMULATOR_PORTS.auth}, evil.example` },
      servername: lanIp,
    });
    assert.equal(commaHostRes.status, 421, "shipped proxy must reject comma-delimited Host");

    const foreignSniRes = await httpsRequest(authUrl, agent, {
      servername: "attacker.local",
      checkServerIdentity: () => undefined,
    });
    assert.equal(foreignSniRes.status, 421, "shipped proxy must reject foreign TLS SNI");

    await testProxyUpgradeHostRejected(lanIp, certPem);
    await runSdkProbeSubprocess(lanIp, certPath);

    proxyChild.kill("SIGTERM");
    await sleep(800);

    let backendDown = false;
    try {
      await httpsRequest(authUrl, agent);
    } catch {
      backendDown = true;
    }
    assert.equal(backendDown, true, "HTTPS probe must fail when shipped proxy is stopped");
  } finally {
    if (!proxyChild.killed) {
      try {
        proxyChild.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    if (proxyLog.trim()) {
      console.warn(`[proxy stderr]\n${proxyLog.trim()}`);
    }
  }
}

async function main() {
  const lanIp = detectPrivateLanIpForTest();
  testProxyHostPolicy(lanIp ?? "192.168.1.50");

  const authUp = await probeTcp(LOOPBACK, EMULATOR_PORTS.auth);
  let emulatorChild = null;
  if (authUp == null) {
    emulatorChild = spawn(
      "firebase",
      [
        "emulators:start",
        "--only",
        "auth,firestore,functions",
        "--project",
        ISOLATED_TEST_PROJECT_ID,
      ],
      {
        cwd: REPO_ROOT,
        stdio: "ignore",
        detached: true,
        env: {
          ...process.env,
          JAVA_HOME: process.env.JAVA_HOME ?? "/usr/lib/jvm/java-25-openjdk-amd64",
        },
      },
    );
    emulatorChild.unref();
  }

  try {
    await waitForEmulators();
    await waitForIsolatedVerifyVendorPinCallable();

    if (!lanIp) {
      console.warn(
        "test-isolated-emulator-network: SKIP LAN HTTPS — no private LAN IP on host; emulator loopback only.",
      );
      console.log("test-isolated-emulator-network: PASS (loopback-only, host policy unit checks)");
      return;
    }

    const devCertBefore = snapshotDevCertHashes();
    const { cert, certPath, testCertDir } = ensureTestCerts(lanIp);
    await runNetworkProbes(lanIp, cert, certPath, testCertDir);
    assertDevCertHashesUnchanged(devCertBefore);
    console.log(
      `test-isolated-emulator-network: PASS (shipped TLS proxy + SDK Auth/Firestore/Functions on ${lanIp})`,
    );
  } finally {
    if (emulatorChild?.pid) {
      try {
        process.kill(-emulatorChild.pid, "SIGTERM");
      } catch {
        try {
          process.kill(emulatorChild.pid, "SIGTERM");
        } catch {
          // ignore
        }
      }
    }
  }
}

if (process.argv.includes("--sdk-probe")) {
  const lanIp = process.argv[process.argv.indexOf("--sdk-probe") + 1];
  const env = {
    ...ISOLATED_ENV,
    VITE_STAGEVERIFY_EMULATOR_HOST: lanIp,
  };
  runSdkOverTlsProxy(lanIp, env)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
} else {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}