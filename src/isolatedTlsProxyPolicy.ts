/**
 * Host / TLS SNI policy for the isolated emulator HTTPS reverse proxy (Node + browser tests).
 * No DOM or Vite import.meta — safe for tsconfig.node via vite.config imports.
 */

/** Fail closed: Host must match the bound LAN IPv4 and this proxy listen port. */
export function isAllowedIsolatedProxyHost(
  hostHeader: string | undefined,
  bindHost: string,
  listenPort: number,
): boolean {
  if (hostHeader == null || typeof hostHeader !== "string") {
    return false;
  }
  const raw = hostHeader.trim();
  if (!raw || raw.includes(",") || /\s/.test(raw)) {
    return false;
  }
  const bind = bindHost.trim().toLowerCase();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(bind)) {
    return false;
  }
  const first = raw.toLowerCase();
  const allowed = new Set([bind, `${bind}:${listenPort}`, `[${bind}]:${listenPort}`]);
  return allowed.has(first);
}

/**
 * Non-empty SNI must equal the bind IPv4. Absent/empty SNI is allowed for IP-literal clients only.
 */
export function isAllowedIsolatedProxyTlsSni(bindHost: string, servername: unknown): boolean {
  const bind = bindHost.trim().toLowerCase();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(bind)) {
    return false;
  }
  let sni = "";
  if (typeof servername === "string") {
    sni = servername.trim().toLowerCase();
  }
  if (!sni) {
    return true;
  }
  return sni === bind;
}