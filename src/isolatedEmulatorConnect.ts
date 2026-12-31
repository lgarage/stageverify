import type { Firestore } from "firebase/firestore";
import type { Functions } from "firebase/functions";
import { getModularInstance } from "@firebase/util";
import { connectFirestoreEmulator } from "firebase/firestore";
import { connectFunctionsEmulator } from "firebase/functions";
import {
  EMULATOR_PORTS,
  formatEmulatorHostForHttpUrl,
  isIsolatedEmulatorHttpsFromEnv,
  type EnvSliceForQr,
} from "./stageverifyIsolatedTest";

type FirestoreWithSettings = Firestore & {
  _getSettings: () => { ssl: boolean; isUsingEmulator?: boolean };
};

/** After connectFirestoreEmulator, force TLS for LAN iPhone (keeps isUsingEmulator when mutated in place). */
export function connectIsolatedFirestoreEmulator(
  db: Firestore,
  host: string,
  port = EMULATOR_PORTS.firestore,
  env: EnvSliceForQr = import.meta.env,
): void {
  connectFirestoreEmulator(db, host, port);
  if (isIsolatedEmulatorHttpsFromEnv(env)) {
    const settings = (db as FirestoreWithSettings)._getSettings();
    settings.ssl = true;
  }
}

export function connectIsolatedFunctionsEmulator(
  functions: Functions,
  host: string,
  port = EMULATOR_PORTS.functions,
  env: EnvSliceForQr = import.meta.env,
): void {
  connectFunctionsEmulator(functions, host, port);
  if (isIsolatedEmulatorHttpsFromEnv(env)) {
    const httpHost = formatEmulatorHostForHttpUrl(host);
    const service = getModularInstance(functions) as Functions & { emulatorOrigin: string };
    service.emulatorOrigin = `https://${httpHost}:${port}`;
  }
}