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

/** Fail-closed boot validation — call before any Firebase initializeApp. */
export function validateIsolatedTestBoot(env: EnvSlice): string | null {
  if (!isIsolatedTestModeFromEnv(env)) {
    return null;
  }

  const host = (env.VITE_STAGEVERIFY_EMULATOR_HOST ?? "").trim();
  if (!host) {
    return (
      "Isolated test mode is on but VITE_STAGEVERIFY_EMULATOR_HOST is missing. " +
      "Set it to 127.0.0.1 on the dev PC or your PC LAN IP when testing from a phone on the same Wi‑Fi."
    );
  }
  if (host.includes("stageverify-db") || host.includes("googleapis.com") || host.includes("cloudfunctions.net")) {
    return "Isolated test mode refused: emulator host must be a local/LAN address, not a live Firebase hostname.";
  }

  return null;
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