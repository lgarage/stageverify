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

type EnvSlice = {
  VITE_STAGEVERIFY_ISOLATED_TEST?: string;
  VITE_STAGEVERIFY_EMULATOR_HOST?: string;
  [key: string]: string | undefined;
};

export function isIsolatedTestModeFromEnv(env: EnvSlice): boolean {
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

function parseIpv4(host: string): number[] | null {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  const octets = host.split(".").map((p) => Number(p));
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  return octets;
}

function isLoopbackIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "::1") return true;
  if (h.startsWith("0:0:0:0:0:0:0:1")) return true;
  return false;
}

function isUniqueLocalIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h.includes(".")) return false;
  if (!h.includes(":")) return false;
  const first = h.split(":")[0] ?? "";
  if (first === "fc" || first === "fd") return true;
  if (first.startsWith("fc") || first.startsWith("fd")) return true;
  if (h.startsWith("fc") || h.startsWith("fd")) return true;
  return false;
}

/** Validates emulator bind host (IP or allowed local hostname). Exported for offline tests. */
export function validateEmulatorHost(rawHost: string): string | null {
  let host = rawHost.trim();
  if (!host) {
    return MISSING_EMULATOR_HOST_MESSAGE;
  }

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(host)) {
    return "Isolated test mode refused: emulator host must be a hostname or IP, not a URL.";
  }
  if (host.includes("/") || host.includes("?") || host.includes("#")) {
    return "Isolated test mode refused: emulator host is malformed.";
  }
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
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

/** Fail-closed boot validation — call before any Firebase initializeApp. */
export function validateIsolatedTestBoot(env: EnvSlice): string | null {
  if (!isIsolatedTestModeFromEnv(env)) {
    return null;
  }

  const host = (env.VITE_STAGEVERIFY_EMULATOR_HOST ?? "").trim();
  if (!host) {
    return MISSING_EMULATOR_HOST_MESSAGE;
  }

  return validateEmulatorHost(host);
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
  return host;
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
    const host = getEmulatorHostFromEnv(env);
    return `http://${host}:${EMULATOR_PORTS.functions}/${ISOLATED_TEST_PROJECT_ID}/${region}/${functionName}`;
  }
  return `https://${region}-${PRODUCTION_FIREBASE_PROJECT_ID}.cloudfunctions.net/${functionName}`;
}

export function getHttpCallableUrl(functionName: string, region = "us-central1"): string {
  return getHttpCallableUrlForEnv(import.meta.env, functionName, region);
}