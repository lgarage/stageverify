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
import { EMULATOR_PORTS, validateStrictPrivateLanIpv4Bind } from "../src/stageverifyIsolatedTestCore.ts";
import {
  isAllowedIsolatedProxyHost,
  isAllowedIsolatedProxyTlsSni,
} from "../src/isolatedTlsProxyPolicy.ts";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CERT_DIR =
  (process.env.STAGEVERIFY_ISOLATED_PROXY_CERT_DIR ?? "").trim() ||
  join(REPO_ROOT, ".certs-isolated-dev");

const LOOPBACK = "127.0.0.1";

function loadTls() {
  const keyPath = join(CERT_DIR, "key.pem");
  const certPath = join(CERT_DIR, "cert.pem");
  if (!existsSync(keyPath) || !existsSync(certPath)) {
    console.error(
      `Missing TLS key/cert under ${CERT_DIR} — run mkcert (see docs/isolated-frontend-test-build.md).`,
    );
    process.exit(1);
  }
  return {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
  };
}

export { isAllowedIsolatedProxyHost, isAllowedIsolatedProxyTlsSni };

function rejectMisdirected(socket, statusLine = "HTTP/1.1 421 Misdirected Request\r\nConnection: close\r\n\r\n") {
  socket.write(statusLine);
  socket.destroy();
}

function clientPolicyOk(req, bindHost, listenPort) {
  const socket = req.socket;
  const sniOk = isAllowedIsolatedProxyTlsSni(bindHost, socket?.servername);
  const hostOk = isAllowedIsolatedProxyHost(req.headers.host, bindHost, listenPort);
  if (process.env.STAGEVERIFY_ISOLATED_PROXY_DEBUG === "1" && (!sniOk || !hostOk)) {
    console.error(
      `[proxy-policy] reject host=${JSON.stringify(req.headers.host)} sni=${JSON.stringify(socket?.servername)} bind=${bindHost} port=${listenPort}`,
    );
  }
  if (!sniOk) {
    return false;
  }
  return hostOk;
}

function proxyHttpRequest(clientReq, clientRes, listenPort, bindHost) {
  if (!clientPolicyOk(clientReq, bindHost, listenPort)) {
    clientRes.writeHead(421, { "Content-Type": "text/plain" });
    clientRes.end("Misdirected request (Host/SNI must match STAGEVERIFY_ISOLATED_LAN_BIND)\n");
    return;
  }
  const headers = { ...clientReq.headers, host: `${LOOPBACK}:${listenPort}` };
  const upstream = httpRequest(
    {
      hostname: LOOPBACK,
      port: listenPort,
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
    console.error(`[proxy:${listenPort}] upstream error`, err.message);
    if (!clientRes.headersSent) {
      clientRes.writeHead(502);
    }
    clientRes.end(`Bad gateway (is the emulator listening on ${LOOPBACK}:${listenPort}?)\n`);
  });
  clientReq.pipe(upstream);
}

function startHttpsProxy(bindHost, listenPort, tls) {
  const server = createHttpsServer(tls, (req, res) => proxyHttpRequest(req, res, listenPort, bindHost));
  server.on("upgrade", (req, socket, head) => {
    if (!isAllowedIsolatedProxyTlsSni(bindHost, socket?.servername)) {
      rejectMisdirectedUpgrade(req, socket);
      return;
    }
    if (!isAllowedIsolatedProxyHost(req.headers.host, bindHost, listenPort)) {
      rejectMisdirectedUpgrade(req, socket);
      return;
    }
    const upstream = httpRequest({
      hostname: LOOPBACK,
      port: listenPort,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `${LOOPBACK}:${listenPort}` },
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
  server.listen(listenPort, bindHost, () => {
    console.log(`[isolated-tls-proxy] https://${bindHost}:${listenPort} -> http://${LOOPBACK}:${listenPort}`);
  });
  return server;
}

function rejectMisdirectedUpgrade(req, socket) {
  rejectMisdirected(socket);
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
    startHttpsProxy(bindHost, port, tls);
  }
  console.log(
    "[isolated-tls-proxy] Transfer only rootCA.pem (mkcert -CAROOT) to iPhone — never rootCA-key.pem.",
  );
}

if (process.argv[1]?.endsWith("isolated-emulator-tls-proxy.mjs")) {
  main();
}