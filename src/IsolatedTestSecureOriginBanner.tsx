import { getIsolatedInsecureOriginMessage } from "./stageverifyIsolatedTest";

/** Warn when isolated test is loaded over insecure HTTP on a LAN device (e.g. iPhone). */
export function IsolatedTestSecureOriginBanner() {
  const message = getIsolatedInsecureOriginMessage();
  if (!message) {
    return null;
  }
  return (
    <div
      role="alert"
      className="fixed left-0 right-0 top-0 z-[9999] border-b border-amber-600 bg-amber-100 px-3 py-2 text-sm text-amber-950 shadow-md"
    >
      <strong className="font-semibold">Isolated test — HTTPS required on phone:</strong>{" "}
      {message}
    </div>
  );
}