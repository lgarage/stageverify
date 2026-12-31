/**
 * Isolated frontend test mode — Vite/browser entry (import.meta.env + window).
 * Shared logic: stageverifyIsolatedTestCore.ts
 */

import {
  type EnvSliceForQr,
  getEmulatorHostFromEnv as getEmulatorHostFromEnvCore,
  getHttpCallableUrlForEnv,
  isIsolatedTestModeFromEnv,
  isolatedQrBaseFromEnv,
  isLoopbackBrowserHostname,
  validateIsolatedTestBoot,
} from "./stageverifyIsolatedTestCore";

export {
  EMULATOR_PORTS,
  ISOLATED_QR_MISSING_ORIGIN_MESSAGE,
  ISOLATED_TEST_PROJECT_ID,
  MISSING_EMULATOR_HOST_MESSAGE,
  PRODUCTION_FIREBASE_PROJECT_ID,
  formatEmulatorHostForHttpUrl,
  getAuthEmulatorUrlForEnv,
  getEmulatorHttpSchemeForEnv,
  getHttpCallableUrlForEnv,
  isolatedTestFirebaseConfig,
  isIsolatedEmulatorHttpsFromEnv,
  isIsolatedTestModeFromEnv,
  isLoopbackBrowserHostname,
  isLoopbackEmulatorHost,
  isStrictPrivateLanIpv4,
  normalizeEmulatorHostForSocket,
  validateEmulatorHost,
  validateIsolatedTestBoot,
  validateIsolatedViteModePairing,
  validateStrictPrivateLanIpv4Bind,
  type EnvSliceForQr,
} from "./stageverifyIsolatedTestCore";

export function isIsolatedTestMode(): boolean {
  return isIsolatedTestModeFromEnv(import.meta.env);
}

export function assertIsolatedTestBoot(): void {
  const reason = validateIsolatedTestBoot(import.meta.env);
  if (reason) {
    throw new Error(`StageVerify isolated test mode refused: ${reason}`);
  }
}

export function getEmulatorHostFromEnv(env: EnvSliceForQr = import.meta.env): string {
  return getEmulatorHostFromEnvCore(env);
}

export function getEmulatorHost(): string {
  return getEmulatorHostFromEnv(import.meta.env);
}

export function getHttpCallableUrl(functionName: string, region = "us-central1"): string {
  return getHttpCallableUrlForEnv(import.meta.env, functionName, region);
}

/** Fail closed when isolated QR helpers would fall back to production gh-pages. */
export function isolatedQrBaseOrThrow(env: EnvSliceForQr, appOrigin?: string): string {
  const fromWindow =
    appOrigin ??
    (typeof window !== "undefined" && window.location.origin
      ? `${window.location.origin}${window.location.pathname}`.replace(/\/$/, "")
      : undefined);
  return isolatedQrBaseFromEnv(env, fromWindow);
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