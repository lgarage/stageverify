import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";
import {
  assertIsolatedTestBoot,
  EMULATOR_PORTS,
  formatEmulatorHostForHttpUrl,
  getEmulatorHost,
  isolatedTestFirebaseConfig,
  isIsolatedTestMode,
  validateIsolatedViteModePairing,
} from "./stageverifyIsolatedTest";

const productionFirebaseConfig = {
  apiKey: "AIzaSyALKllET2wQoAm7-3RiHrRJjMsVq315WaE",
  authDomain: "stageverify-db.firebaseapp.com",
  projectId: "stageverify-db",
  storageBucket: "stageverify-db.firebasestorage.app",
  messagingSenderId: "784751243681",
  appId: "1:784751243681:web:31fa71762b94f878fd1be0",
} as const;

const isolatedPairingReason = validateIsolatedViteModePairing(import.meta.env);
if (isolatedPairingReason) {
  throw new Error(`StageVerify isolated test mode refused: ${isolatedPairingReason}`);
}

if (isIsolatedTestMode()) {
  assertIsolatedTestBoot();
}

const firebaseConfig = isIsolatedTestMode()
  ? isolatedTestFirebaseConfig
  : productionFirebaseConfig;

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
/** Firestore lives in `firebaseDb.ts` so `#/s` PIN does not start long-polling on iOS. */
export const functions = getFunctions(app, "us-central1");

if (isIsolatedTestMode()) {
  const host = getEmulatorHost();
  const httpHost = formatEmulatorHostForHttpUrl(host);
  connectAuthEmulator(auth, `http://${httpHost}:${EMULATOR_PORTS.auth}`, {
    disableWarnings: true,
  });
  connectFunctionsEmulator(functions, host, EMULATOR_PORTS.functions);
}
