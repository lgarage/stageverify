/**
 * Explicit isolated frontend test mode: fictitious Firebase project + local emulators only.
 * Enabled only when Vite sets VITE_STAGEVERIFY_ISOLATED_TEST at build time (see `.env.isolated-test`).
 */

export const ISOLATED_TEST_PROJECT_ID = "demo-stageverify-isolated";

export const PRODUCTION_FIREBASE_PROJECT_ID = "stageverify-db";

export const EMULATOR_PORTS = {
  auth: 9099,
  firestore: 8080,
  functions: 5001,
} as const;

const TRUTHY = new Set(["1", "true", "yes"]);

export type EnvSliceForQr = {
  MODE?: string;
  VITE_STAGEVERIFY_ISOLATED_TEST?: string;
  VITE_STAGEVERIFY_EMULATOR_HOST?: string;
  VITE_STAGEVERIFY_EMULATOR_HTTPS?: string;
  [key: string]: string | undefined;
};

type EnvSlice = EnvSliceForQr;

export function isIsolatedTestModeFromEnv(env: EnvSlice = {}): boolean {
  const flag = (env.VITE_STAGEVERIFY_ISOLATED_TEST ?? "").trim().toLowerCase();
  return TRUTHY.has(flag);
}

export function isIsolatedTestMode(): boolean {
  return isIsolatedTestModeFromEnv(import.meta.env);
}

const LIVE_FIREBASE_HOST_MARKERS = [
  "stageverify-db",
  "googleapis.com",
  "cloudfunctions.net",
  "firebaseapp.com",
  "firebasestorage.app",
] as const;

const ALLOWED_LOCAL_HOSTNAMES = new Set(["localhost"]);

const MISSING_EMULATOR_HOST_MESSAGE =
  "Isolated test mode is on but VITE_STAGEVERIFY_EMULATOR_HOST is missing. " +
  "Set it to 127.0.0.1 on the dev PC or your PC LAN IP when testing from a phone on the same Wi‑Fi.";

const LAN_REQUIRES_TLS_MESSAGE =
  "Isolated test with a LAN emulator host requires VITE_STAGEVERIFY_EMULATOR_HTTPS=1, " +
  "npm run emulators:isolated-test (loopback only), npm run proxy:isolated-emulators, " +
  "and HTTPS Vite — see docs/isolated-frontend-test-build.md (iPhone on the same Wi‑Fi).";

const ISOLATED_QR_MISSING_ORIGIN_MESSAGE =
  "Isolated test mode cannot build QR URLs without the current app origin. " +
  "Open the app in a browser (or pass an explicit origin in offline tests).";

function isPrivateOrLoopbackIpv4(octets: number[]): boolean {
  if (octets.length !== 4) return false;
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return false;
  const [a, b] = octets;
  // 127.0.0.0/8 loopback
  if (a === 127) return true;
  // 10.0.0.0/8
  if (a === 10) return true;
  // 172.16.0.0/12
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16
  if (a === 192 && b === 168) return true;
  // 169.254.0.0/16 link-local
  if (a === 169 && b === 254) return true;
  return false;
}

/** RFC1918 private LAN only — excludes loopback, link-local, IPv6, and public addresses. */
export function isStrictPrivateLanIpv4(socketHost: string): boolean {
  const ipv4 = parseIpv4(normalizeEmulatorHostForSocket(socketHost));
  if (!ipv4) return false;
  const [a, b] = ipv4;
  if (a === 10) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function validateStrictPrivateLanIpv4Bind(rawHost: string): string | null {
  const host = normalizeEmulatorHostForSocket(rawHost.trim());
  if (!host) {
    return "Private LAN bind refused: host is empty.";
  }
  const asIpv4 = parseIpv4(host);
  if (!asIpv4) {
    return (
      "Private LAN bind refused: must be a private LAN IPv4 address " +
      "(10.x, 172.16–31.x, or 192.168.x) — not IPv6, hostname, loopback, or link-local."
    );
  }
  if (!isStrictPrivateLanIpv4(host)) {
    return (
      "Private LAN bind refused: must be RFC1918 private IPv4 only " +
      "(not loopback, link-local, or public internet)."
    );
  }
  return null;
}

function parseIpv4(host: string): number[] | null {
  if (!/^(\d{1,3})(\.\d{1,3}){3}$/.test(host)) return null;
  const parts = host.split(".");
  const octets: number[] = [];
  for (const part of parts) {
    if (part.length > 1 && part.startsWith("0")) return null;
    const o = Number(part);
    if (!Number.isInteger(o) || o < 0 || o > 255) return null;
    octets.push(o);
  }
  return octets;
}

function stripOptionalIpv6Brackets(host: string): string {
  const t = host.trim();
  if (t.startsWith("[") && t.endsWith("]")) return t.slice(1, -1);
  return t;
}

/** Host for connect*Emulator (no brackets). */
export function normalizeEmulatorHostForSocket(rawHost: string): string {
  return stripOptionalIpv6Brackets(rawHost.trim());
}

/** Host for HTTP URLs (IPv6 bracketed). */
export function formatEmulatorHostForHttpUrl(socketHost: string): string {
  if (socketHost.includes(":") && !socketHost.includes(".")) {
    return `[${socketHost}]`;
  }
  return socketHost;
}

function isLoopbackIpv6(host: string): boolean {
  const h = host.toLowerCase();
  return h === "::1" || h === "0:0:0:0:0:0:0:1";
}

function isUniqueLocalIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (!h.includes(":") || h.includes(".")) return false;
  if (!/^[0-9a-f:]+$/.test(h)) return false;
  if (!(h.startsWith("fc") || h.startsWith("fd"))) return false;
  return true;
}

export function isIsolatedEmulatorHttpsFromEnv(env: EnvSlice = {}): boolean {
  const flag = (env.VITE_STAGEVERIFY_EMULATOR_HTTPS ?? "").trim().toLowerCase();
  return TRUTHY.has(flag);
}

export function isLoopbackEmulatorHost(host: string): boolean {
  const socket = normalizeEmulatorHostForSocket(host);
  const lower = socket.toLowerCase();
  if (lower === "localhost" || lower === "::1") return true;
  const ipv4 = parseIpv4(socket);
  if (ipv4 && ipv4[0] === 127) return true;
  return false;
}

export function getEmulatorHttpSchemeForEnv(env: EnvSlice): "http" | "https" {
  if (isIsolatedTestModeFromEnv(env) && isIsolatedEmulatorHttpsFromEnv(env)) {
    return "https";
  }
  return "http";
}

/** Validates emulator bind host (IP or allowed local hostname). Exported for offline tests. */
export function validateEmulatorHost(rawHost: string): string | null {
  let host = stripOptionalIpv6Brackets(rawHost.trim());
  if (!host) {
    return MISSING_EMULATOR_HOST_MESSAGE;
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    return "Isolated test mode refused: emulator host must be a hostname or IP, not a URL.";
  }
  if (host.includes("/") || host.includes("?") || host.includes("#") || host.includes("@") || host.includes("%")) {
    return "Isolated test mode refused: emulator host is malformed.";
  }
  if (host.includes(":") && !host.includes("::")) {
    // host:port (single colon IPv4 port) — reject so ports stay on EMULATOR_PORTS
    const portSep = host.lastIndexOf(":");
    const maybePort = host.slice(portSep + 1);
    if (/^\d+$/.test(maybePort) && parseIpv4(host.slice(0, portSep)) !== null) {
      return "Isolated test mode refused: do not include a port in VITE_STAGEVERIFY_EMULATOR_HOST.";
    }
  }

  const lower = host.toLowerCase();
  for (const marker of LIVE_FIREBASE_HOST_MARKERS) {
    if (lower.includes(marker)) {
      return "Isolated test mode refused: emulator host must be a local/LAN address, not a live Firebase hostname.";
    }
  }

  const ipv4 = parseIpv4(host);
  if (ipv4) {
    if (!isPrivateOrLoopbackIpv4(ipv4)) {
      return "Isolated test mode refused: emulator host must be loopback or a private/LAN IPv4 address.";
    }
    return null;
  }

  if (isLoopbackIpv6(host) || isUniqueLocalIpv6(host)) {
    return null;
  }

  if (ALLOWED_LOCAL_HOSTNAMES.has(lower)) {
    return null;
  }

  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return "Isolated test mode refused: emulator host is not a valid IPv4 address.";
  }

  return (
    "Isolated test mode refused: emulator host must be localhost, loopback, or a private/LAN IP " +
    "(not a public hostname or internet address)."
  );
}

/** Vite mode and isolated flag must agree (fail closed). */
export function validateIsolatedViteModePairing(env: EnvSlice): string | null {
  const mode = (env.MODE ?? "").trim();
  const isolated = isIsolatedTestModeFromEnv(env);
  if (mode === "isolated-test" && !isolated) {
    return (
      "Vite isolated-test mode requires VITE_STAGEVERIFY_ISOLATED_TEST=1 " +
      "(see .env.isolated-test; do not override the flag to reach live Firebase)."
    );
  }
  if (isolated && mode !== "isolated-test") {
    return (
      "VITE_STAGEVERIFY_ISOLATED_TEST is enabled but this bundle was not built with " +
      "`vite --mode isolated-test`."
    );
  }
  return null;
}

/** Fail-closed boot validation — call before any Firebase initializeApp. */
export function validateIsolatedTestBoot(env: EnvSlice): string | null {
  const pairing = validateIsolatedViteModePairing(env);
  if (pairing) {
    return pairing;
  }

  if (!isIsolatedTestModeFromEnv(env)) {
    return null;
  }

  const host = (env.VITE_STAGEVERIFY_EMULATOR_HOST ?? "").trim();
  if (!host) {
    return MISSING_EMULATOR_HOST_MESSAGE;
  }

  const hostReason = validateEmulatorHost(host);
  if (hostReason) {
    return hostReason;
  }

  if (!isLoopbackEmulatorHost(host) && !isIsolatedEmulatorHttpsFromEnv(env)) {
    return LAN_REQUIRES_TLS_MESSAGE;
  }

  return null;
}

/** Fail closed when isolated QR helpers would fall back to production gh-pages. */
export function isolatedQrBaseOrThrow(env: EnvSliceForQr, appOrigin?: string): string {
  const fromWindow =
    appOrigin ??
    (typeof window !== "undefined" && window.location.origin
      ? `${window.location.origin}${window.location.pathname}`.replace(/\/$/, "")
      : undefined);
  if (fromWindow) {
    return fromWindow.replace(/\/$/, "");
  }
  if (isIsolatedTestModeFromEnv(env)) {
    throw new Error(ISOLATED_QR_MISSING_ORIGIN_MESSAGE);
  }
  return "https://lgarage.github.io/stageverify";
}

export function getAuthEmulatorUrlForEnv(env: EnvSlice): string {
  const socketHost = getEmulatorHostFromEnv(env);
  const httpHost = formatEmulatorHostForHttpUrl(socketHost);
  const scheme = getEmulatorHttpSchemeForEnv(env);
  return `${scheme}://${httpHost}:${EMULATOR_PORTS.auth}`;
}

export function assertIsolatedTestBoot(): void {
  const reason = validateIsolatedTestBoot(import.meta.env);
  if (reason) {
    throw new Error(`StageVerify isolated test mode refused: ${reason}`);
  }
}

export const isolatedTestFirebaseConfig = {
  apiKey: "fake-isolated-test-api-key",
  authDomain: "localhost",
  projectId: ISOLATED_TEST_PROJECT_ID,
  storageBucket: `${ISOLATED_TEST_PROJECT_ID}.appspot.com`,
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:isolated-test-demo",
} as const;

export function getEmulatorHostFromEnv(env: EnvSlice = import.meta.env): string {
  const host = (env.VITE_STAGEVERIFY_EMULATOR_HOST ?? "").trim();
  if (!host) {
    throw new Error("getEmulatorHostFromEnv called without VITE_STAGEVERIFY_EMULATOR_HOST");
  }
  if (isIsolatedTestModeFromEnv(env)) {
    const reason = validateEmulatorHost(host);
    if (reason) {
      throw new Error(`StageVerify isolated test mode refused: ${reason}`);
    }
  }
  return normalizeEmulatorHostForSocket(host);
}

export function getEmulatorHost(): string {
  return getEmulatorHostFromEnv(import.meta.env);
}

/** HTTP surface for raw fetch callables (emulator vs production). */
export function getHttpCallableUrlForEnv(
  env: EnvSlice,
  functionName: string,
  region = "us-central1",
): string {
  if (isIsolatedTestModeFromEnv(env)) {
    const socketHost = getEmulatorHostFromEnv(env);
    const httpHost = formatEmulatorHostForHttpUrl(socketHost);
    const scheme = getEmulatorHttpSchemeForEnv(env);
    return `${scheme}://${httpHost}:${EMULATOR_PORTS.functions}/${ISOLATED_TEST_PROJECT_ID}/${region}/${functionName}`;
  }
  return `https://${region}-${PRODUCTION_FIREBASE_PROJECT_ID}.cloudfunctions.net/${functionName}`;
}

export function getHttpCallableUrl(functionName: string, region = "us-central1"): string {
  return getHttpCallableUrlForEnv(import.meta.env, functionName, region);
}

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isLoopbackBrowserHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  if (LOOPBACK_HOSTNAMES.has(h)) return true;
  return h.startsWith("127.");
}

/**
 * When isolated test runs on a phone over plain HTTP (LAN IP), crypto.subtle / PIN hashing fail.
 * Loopback / localhost are secure contexts even over HTTP; gh-pages prod is unchanged.
 */
export function getIsolatedInsecureOriginMessage(): string | null {
  if (!isIsolatedTestMode()) {
    return null;
  }
  if (typeof window === "undefined") {
    return null;
  }
  if (window.isSecureContext) {
    return null;
  }
  const host = window.location.hostname;
  if (isLoopbackBrowserHostname(host)) {
    return null;
  }
  return (
    "This isolated test build is open over plain HTTP, which is not a secure browser context on a phone. " +
    "PIN and vendor crypto will not work until you serve the app over HTTPS from your PC (see " +
    "docs/isolated-frontend-test-build.md — iPhone on the same Wi‑Fi)."
  );
}