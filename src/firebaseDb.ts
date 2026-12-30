import { initializeFirestore } from "firebase/firestore";
import { app } from "./firebase";
import { isIOS } from "./deviceDetect";
import { connectIsolatedFirestoreEmulator } from "./isolatedEmulatorConnect";
import { getEmulatorHost, isIsolatedTestMode } from "./stageverifyIsolatedTest";

/** iOS Safari often hangs on Firestore WebChannel — long polling is more reliable. */
export const db = initializeFirestore(app, {
  experimentalForceLongPolling: isIOS(),
});

if (isIsolatedTestMode()) {
  connectIsolatedFirestoreEmulator(db, getEmulatorHost());
}
