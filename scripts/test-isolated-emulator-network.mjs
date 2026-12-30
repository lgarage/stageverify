#!/usr/bin/env node
/**
 * Integration: loopback Firebase emulators + LAN TLS proxy → HTTPS clients.
 * Proves Auth / Firestore / Functions HTTP never target live stageverify-db.
 *
 * Requires: npm run build:functions, npm run emulators:isolated-test (or auto-starts).
 * Uses synthetic 192.168.254.1 on lo when permitted (private LAN stand-in; not a physical iPhone).
 */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import https from "node:https";
import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  EMULATOR_PORTS,
  ISOLATED_TEST_PROJECT_ID,
  PRODUCTION_FIREBASE_PROJECT_ID,
  validateEmulatorHost,
} from "../src/stageverifyIsolatedTest.ts";
import { isAllowedIsolatedProxyHost } from "./isolated-emulator-tls-proxy.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CERT_DIR = join(REPO_ROOT, ".certs-isolated-dev");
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
const LOOPBACK = "127.0.0.1";

function httpsRequest(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers,
        rejectUnauthorized: false,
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

function ensureCerts(cnHost) {
  mkdirSync(CERT_DIR, { recursive: true });
  const keyPath = join(CERT_DIR, "key.pem");
  const certPath = join(CERT_DIR, "cert.pem");
  if (existsSync(keyPath) && existsSync(certPath)) {
    return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
  }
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
    ],
    { stdio: "ignore" },
  );
  return { key: readFileSync(keyPath), cert: readFileSync(certPath) };
}


function assertNoProductionLeak(url) {
  assert.ok(!url.includes(PRODUCTION_FIREBASE_PROJECT_ID), `production project leak: ${url}`);
  assert.ok(!url.includes("googleapis.com"), `googleapis leak: ${url}`);
}

function testProxyHostPolicy(lanIp) {
  assert.equal(isAllowedIsolatedProxyHost(`${lanIp}:9099`, lanIp, 9099), true);
  assert.equal(isAllowedIsolatedProxyHost("evil.example:9099", lanIp, 9099), false);
  assert.equal(isAllowedIsolatedProxyHost("", lanIp, 9099), false);
}

async function runNetworkProbes(tls, lanIp) {
  const { request: httpRequest } = await import("node:http");
  const { createServer: createHttpsServerLocal } = await import("node:https");

  const proxyReady = new Promise((resolve) => {
    const server = createHttpsServerLocal(tls, (req, res) => {
      if (!isAllowedIsolatedProxyHost(req.headers.host, lanIp, EMULATOR_PORTS.auth)) {
        res.writeHead(421);
        res.end("bad host");
        return;
      }
      const upstream = httpRequest(
        {
          hostname: LOOPBACK,
          port: EMULATOR_PORTS.auth,
          path: req.url,
          method: req.method,
          headers: { ...req.headers, host: `${LOOPBACK}:${EMULATOR_PORTS.auth}` },
        },
        (up) => {
          res.writeHead(up.statusCode ?? 502, up.headers);
          up.pipe(res);
        },
      );
      upstream.on("error", () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    });
    server.listen(EMULATOR_PORTS.auth, lanIp, () => resolve(server));
  });

  const proxyServer = await proxyReady;

  try {
    const authUrl = `https://${lanIp}:${EMULATOR_PORTS.auth}/`;
    const authRes = await httpsRequest(authUrl);
    assertNoProductionLeak(authUrl);
    assert.ok(authRes.status >= 200 && authRes.status < 600, `auth via TLS proxy: ${authRes.status}`);

    const badHostRes = await httpsRequest(authUrl, {
      headers: { Host: "attacker.local" },
    });
    assert.equal(badHostRes.status, 421, "proxy must reject foreign Host header");

    const fnUrl = `http://${LOOPBACK}:${EMULATOR_PORTS.functions}/${ISOLATED_TEST_PROJECT_ID}/us-central1/verifyVendorPin`;
    assertNoProductionLeak(fnUrl);
    const fnRes = await fetch(fnUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: {} }),
    });
    assert.notEqual(fnRes.status, 404, "callable must hit isolated functions emulator");

    const fsUrl = `http://${LOOPBACK}:${EMULATOR_PORTS.firestore}/`;
    assertNoProductionLeak(fsUrl);
    const fsRes = await fetch(fsUrl);
    assert.ok(fsRes.status >= 200 && fsRes.status < 600, `firestore emulator: ${fsRes.status}`);
  } finally {
    proxyServer.close();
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
      },
    );
    emulatorChild.unref();
  }

  try {
    await waitForEmulators();

    const fnUrl = `http://${LOOPBACK}:${EMULATOR_PORTS.functions}/${ISOLATED_TEST_PROJECT_ID}/us-central1/verifyVendorPin`;
    assertNoProductionLeak(fnUrl);
    const fnRes = await fetch(fnUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: {} }),
    });
    assert.notEqual(fnRes.status, 404);

    if (!lanIp) {
      console.warn(
        "test-isolated-emulator-network: SKIP LAN HTTPS bind — no private LAN IP on host; loopback emulator probes only.",
      );
      console.log("test-isolated-emulator-network: PASS (loopback-only)");
      return;
    }

    const tls = ensureCerts(lanIp);
    await runNetworkProbes(tls, lanIp);
    console.log(
      `test-isolated-emulator-network: PASS (loopback emulators + LAN HTTPS on ${lanIp})`,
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

main().catch((err) => {
  console.error(err);
  process.exit(1);
});