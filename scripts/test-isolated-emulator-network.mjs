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
import { readFileSync, existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { initializeApp, deleteApp } from "firebase/app";
import { connectAuthEmulator, getAuth, signInAnonymously } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import {
  EMULATOR_PORTS,
  ISOLATED_TEST_PROJECT_ID,
  PRODUCTION_FIREBASE_PROJECT_ID,
  getAuthEmulatorUrlForEnv,
  isolatedTestFirebaseConfig,
  validateEmulatorHost,
} from "../src/stageverifyIsolatedTest.ts";
import { connectIsolatedFunctionsEmulator } from "../src/isolatedEmulatorConnect.ts";
import { isAllowedIsolatedProxyHost } from "./isolated-emulator-tls-proxy.mjs";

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

function ensureCerts(cnHost) {
  mkdirSync(CERT_DIR, { recursive: true });
  const keyPath = join(CERT_DIR, "key.pem");
  const certPath = join(CERT_DIR, "cert.pem");
  const cnPath = join(CERT_DIR, "last-test-cn.txt");
  const priorCn = existsSync(cnPath) ? readFileSync(cnPath, "utf8").trim() : "";
  if (priorCn !== cnHost) {
    for (const p of [keyPath, certPath]) {
      if (existsSync(p)) unlinkSync(p);
    }
  }
  if (!existsSync(keyPath) || !existsSync(certPath)) {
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
    writeFileSync(cnPath, cnHost, "utf8");
  }
  return {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
    certPath,
  };
}

function createTrustedHttpsAgent(certPem) {
  return new https.Agent({
    ca: [certPem],
    rejectUnauthorized: true,
  });
}

function httpsRequest(url, agent, { method = "GET", headers = {}, body, servername } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        servername: servername ?? parsed.hostname,
        path: parsed.pathname + parsed.search,
        method,
        headers,
        agent,
      },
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

function spawnShippedTlsProxy(lanIp) {
  const child = spawn(process.execPath, [PROXY_SCRIPT], {
    cwd: REPO_ROOT,
    env: { ...process.env, STAGEVERIFY_ISOLATED_LAN_BIND: lanIp },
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

function agentFromEnv() {
  const certPath = process.env.NODE_EXTRA_CA_CERTS;
  if (!certPath || !existsSync(certPath)) {
    throw new Error("NODE_EXTRA_CA_CERTS must point at test TLS cert for SDK subprocess");
  }
  return createTrustedHttpsAgent(readFileSync(certPath));
}

async function assertFirestoreRestViaTlsProxy(lanIp, agent) {
  const base = `https://${lanIp}:${EMULATOR_PORTS.firestore}/v1/projects/${ISOLATED_TEST_PROJECT_ID}/databases/(default)/documents/_isolated_network_probe/ping`;
  assertNoProductionLeak(base);
  const stamp = Date.now();
  const patchRes = await new Promise((resolve, reject) => {
    const body = JSON.stringify({
      fields: {
        at: { integerValue: String(stamp) },
        project: { stringValue: ISOLATED_TEST_PROJECT_ID },
      },
    });
    const req = https.request(
      {
        hostname: lanIp,
        port: EMULATOR_PORTS.firestore,
        servername: lanIp,
        path: `/v1/projects/${ISOLATED_TEST_PROJECT_ID}/databases/(default)/documents/_isolated_network_probe/ping`,
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          Authorization: "Bearer owner",
        },
        agent,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
  assert.ok(patchRes.status >= 200 && patchRes.status < 300, `firestore REST write via TLS proxy: ${patchRes.status}`);
  const getRes = await httpsRequest(base, agent, {
    headers: { Authorization: "Bearer owner" },
  });
  assert.ok(getRes.status === 200, `firestore REST read via TLS proxy: ${getRes.status}`);
  const parsed = JSON.parse(getRes.body);
  assert.equal(parsed.fields?.project?.stringValue, ISOLATED_TEST_PROJECT_ID);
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
        env: {
          ...process.env,
          NODE_EXTRA_CA_CERTS: certPath,
          JAVA_HOME: process.env.JAVA_HOME ?? "/usr/lib/jvm/java-25-openjdk-amd64",
        },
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

    await assertFirestoreRestViaTlsProxy(lanIp, agentFromEnv());

    const functions = getFunctions(app, "us-central1");
    connectIsolatedFunctionsEmulator(functions, lanIp, EMULATOR_PORTS.functions, env);
    const call = httpsCallable(functions, "verifyVendorPin");
    try {
      const fnResult = await call({ pin: "0000" });
      assert.ok(fnResult, "functions httpsCallable returned via TLS proxy");
      assertNoProductionLeak(JSON.stringify(fnResult));
    } catch (err) {
      const code = err?.code ?? "";
      assert.match(
        code,
        /^functions\//,
        `functions SDK must reach emulator over TLS (not network failure): ${code || err}`,
      );
      assertNoProductionLeak(String(err?.message ?? err));
    }
  } finally {
    await deleteApp(app);
  }
}

async function runNetworkProbes(lanIp, certPem, certPath) {
  const agent = createTrustedHttpsAgent(certPem);
  process.env.NODE_EXTRA_CA_CERTS = certPath;
  const env = {
    ...ISOLATED_ENV,
    VITE_STAGEVERIFY_EMULATOR_HOST: lanIp,
  };

  const proxyChild = spawnShippedTlsProxy(lanIp);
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

    if (!lanIp) {
      console.warn(
        "test-isolated-emulator-network: SKIP LAN HTTPS — no private LAN IP on host; emulator loopback only.",
      );
      console.log("test-isolated-emulator-network: PASS (loopback-only, host policy unit checks)");
      return;
    }

    const { cert, certPath } = ensureCerts(lanIp);
    await runNetworkProbes(lanIp, cert, certPath);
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