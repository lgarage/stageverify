#!/usr/bin/env node
/**
 * TLS reverse proxy: private LAN IPv4 only → loopback Firebase emulators.
 * Keeps emulator ports off the public internet; no --host 0.0.0.0 on firebase CLI.
 */
import { createServer as createHttpsServer } from "node:https";
import { request as httpRequest } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  EMULATOR_PORTS,
  validateStrictPrivateLanIpv4Bind,
} from "../src/stageverifyIsolatedTest.ts";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CERT_DIR = join(REPO_ROOT, ".certs-isolated-dev");

const LOOPBACK = "127.0.0.1";

function loadTls() {
  const keyPath = join(CERT_DIR, "key.pem");
  const certPath = join(CERT_DIR, "cert.pem");
  if (!existsSync(keyPath) || !existsSync(certPath)) {
    console.error(
      "Missing .certs-isolated-dev/key.pem or cert.pem — run mkcert (see docs/isolated-frontend-test-build.md).",
    );
    process.exit(1);
  }
  return {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
  };
}

/** Fail closed: only accept Host for the bound LAN IPv4 and this proxy port (no foreign SNI/Host claims). */
export function isAllowedIsolatedProxyHost(hostHeader, bindHost, listenPort) {
  if (!hostHeader || typeof hostHeader !== "string") {
    return false;
  }
  const first = hostHeader.split(",")[0].trim().toLowerCase();
  const bind = bindHost.trim().toLowerCase();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(bind)) {
    return false;
  }
  const allowed = new Set([
    bind,
    `${bind}:${listenPort}`,
    `[${bind}]:${listenPort}`,
  ]);
  return allowed.has(first);
}

function rejectMisdirectedUpgrade(req, socket) {
  socket.write("HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\n\r\n");
  socket.destroy();
}

function proxyHttpRequest(clientReq, clientRes, targetPort, bindHost) {
  if (
    !isAllowedIsolatedProxyHost(clientReq.headers.host, bindHost, targetPort)
  ) {
    clientRes.writeHead(421, { "Content-Type": "text/plain" });
    clientRes.end("Misdirected request (Host must match STAGEVERIFY_ISOLATED_LAN_BIND)\n");
    return;
  }
  const headers = { ...clientReq.headers, host: `${LOOPBACK}:${targetPort}` };
  const upstream = httpRequest(
    {
      hostname: LOOPBACK,
      port: targetPort,
      path: clientReq.url,
      method: clientReq.method,
      headers,
    },
    (upstreamRes) => {
      clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(clientRes);
    },
  );
  upstream.on("error", (err) => {
    console.error(`[proxy:${targetPort}] upstream error`, err.message);
    if (!clientRes.headersSent) {
      clientRes.writeHead(502);
    }
    clientRes.end(`Bad gateway (is the emulator listening on ${LOOPBACK}:${targetPort}?)\n`);
  });
  clientReq.pipe(upstream);
}

function startHttpsProxy(bindHost, port, targetPort, tls) {
  const server = createHttpsServer(tls, (req, res) =>
    proxyHttpRequest(req, res, targetPort, bindHost),
  );
  server.on("upgrade", (req, socket, head) => {
    if (!isAllowedIsolatedProxyHost(req.headers.host, bindHost, targetPort)) {
      rejectMisdirectedUpgrade(req, socket);
      return;
    }
    const upstream = httpRequest({
      hostname: LOOPBACK,
      port: targetPort,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `${LOOPBACK}:${targetPort}` },
    });
    upstream.on("upgrade", (upstreamRes, upstreamSocket, upstreamHead) => {
      socket.write(
        `HTTP/1.1 ${upstreamRes.statusCode} ${upstreamRes.statusMessage}\r\n` +
          Object.entries(upstreamRes.headers)
            .map(([k, v]) => `${k}: ${v}`)
            .join("\r\n") +
          "\r\n\r\n",
      );
      if (upstreamHead?.length) upstreamSocket.write(upstreamHead);
      if (head?.length) upstreamSocket.write(head);
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
    });
    upstream.on("error", () => socket.destroy());
    upstream.end();
  });
  server.listen(port, bindHost, () => {
    console.log(`[isolated-tls-proxy] https://${bindHost}:${port} -> http://${LOOPBACK}:${targetPort}`);
  });
  return server;
}

function main() {
  const bindHost = (process.env.STAGEVERIFY_ISOLATED_LAN_BIND ?? "").trim();
  if (!bindHost) {
    console.error(
      "Set STAGEVERIFY_ISOLATED_LAN_BIND to your PC private LAN IPv4 (e.g. 192.168.1.50). Never use 0.0.0.0.",
    );
    process.exit(1);
  }
  if (bindHost === "0.0.0.0" || bindHost === "::") {
    console.error("Refusing wildcard bind. Use your specific private LAN IPv4 only.");
    process.exit(1);
  }
  const bindReason = validateStrictPrivateLanIpv4Bind(bindHost);
  if (bindReason) {
    console.error(bindReason);
    process.exit(1);
  }

  const tls = loadTls();
  const entries = [
    ["auth", EMULATOR_PORTS.auth],
    ["firestore", EMULATOR_PORTS.firestore],
    ["functions", EMULATOR_PORTS.functions],
  ];
  for (const [, port] of entries) {
    startHttpsProxy(bindHost, port, port, tls);
  }
  console.log(
    "[isolated-tls-proxy] Transfer only rootCA.pem (mkcert -CAROOT) to iPhone — never rootCA-key.pem.",
  );
}

if (process.argv[1]?.endsWith("isolated-emulator-tls-proxy.mjs")) {
  main();
}