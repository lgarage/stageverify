import { connectFirestoreEmulator, initializeFirestore } from "firebase/firestore";
import { app } from "./firebase";
import { isIOS } from "./deviceDetect";
import {
  EMULATOR_PORTS,
  getEmulatorHost,
  isIsolatedTestMode,
} from "./stageverifyIsolatedTest";

/** iOS Safari often hangs on Firestore WebChannel — long polling is more reliable. */
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: isIOS(),
});

if (isIsolatedTestMode()) {
  const host = getEmulatorHost();
  connectFirestoreEmulator(db, host, EMULATOR_PORTS.firestore);
}
