# Isolated frontend test build (local emulators only)

Use this mode when Dan needs a **safe** StageVerify UI build that never talks to live `stageverify-db` Firebase. It is opt-in via Vite mode `isolated-test`; normal `npm run dev` / production gh-pages behavior is unchanged.

## What it does

- Uses fictitious project id `demo-stageverify-isolated` (not `stageverify-db`).
- Connects **Auth**, **Firestore**, and **Cloud Functions** SDK clients to local emulators before any use.
- Routes **raw `fetch` callables** (vendor PIN, pickup token, phase-2 HTTP clients) to the Functions emulator HTTP surface (`http` on PC loopback, `https` on LAN when configured).
- **Disables** automatic `seedFirestore()` in dev.
- **Strips** `index.html` production CF warmup pings (those hit live `cloudfunctions.net`).
- **Refuses to boot** if isolated mode is on but `VITE_STAGEVERIFY_EMULATOR_HOST` is missing, malformed, a public internet host, or a live Firebase hostname.
- **LAN iPhone path:** refuses boot unless `VITE_STAGEVERIFY_EMULATOR_HTTPS=1` and you use the TLS proxy below (no plain HTTP to emulators from an `https://` app).
- **Demo scan QRs** (`#/demo/vendor-scan`, `#/demo/pickup-scan`) use the **real URL builders** and encode the **current app origin** in isolated mode — never production gh-pages unless `forPrint` in non-isolated builds.
- Shows a **top banner** on phone when the page is not a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts) (plain HTTP on a LAN IP). PIN / `crypto.subtle` flows need HTTPS on the phone.

## Security model (PC + iPhone)

| Surface | Bind address | Notes |
|--------|---------------|--------|
| Firebase emulators | `127.0.0.1` only (`firebase.json`) | **No** `emulators:start --host` (Firebase CLI v16 does not support it). |
| TLS emulator proxy | Your **private LAN IPv4 only** (`STAGEVERIFY_ISOLATED_LAN_BIND`) | Terminates HTTPS → forwards to loopback emulators. **Never** `0.0.0.0`. |
| Vite isolated dev | `127.0.0.1` or same LAN IP (`STAGEVERIFY_ISOLATED_DEV_BIND_HOST`) | HTTPS optional on PC; required on phone. |

No public tunnels, no exposing emulator ports on all interfaces.

## Prerequisites (PC)

1. Install deps: `npm ci` and `npm ci --prefix functions`.
2. **JDK 25+** for `firebase-tools` 16.x (Firestore emulator). Ubuntu example:

   ```bash
   sudo apt-get install -y openjdk-25-jdk-headless
   export JAVA_HOME=/usr/lib/jvm/java-25-openjdk-amd64
   ```

3. Build functions: `npm run build:functions`.
4. Start emulators (loopback only):

   ```bash
   npm run emulators:isolated-test
   ```

5. Seed emulator data with existing **script** tests/fixtures as needed. **Do not** run `seedFirestore` or live `cleanup:demo-data` against production.

**Cursor Cloud Agent:** same commands from the repo root. There is **no** shareable LAN URL for physical iPhone smoke from the VM — use PC Wi‑Fi steps below. On-VM browser smoke uses `http://127.0.0.1:5173/stageverify/` only.

## Run on the development PC (loopback)

```bash
npm run dev:isolated-test
```

Open `http://127.0.0.1:5173/stageverify/` (default `.env.isolated-test` uses `VITE_STAGEVERIFY_EMULATOR_HOST=127.0.0.1`).

Isolated builds write to `dist-isolated/` (production `npm run build` still uses `dist/`).

## iPhone on the same Wi‑Fi (HTTPS + TLS proxy)

Safari on a phone treats `http://192.168.x.x` as **not** a secure context, and an `https://` app cannot call **http** emulators (mixed active content). The supported path:

1. Emulators on **loopback** (`npm run emulators:isolated-test`).
2. **TLS proxy** on your LAN IP only (terminates HTTPS, forwards to `127.0.0.1`).
3. **Vite** serves the app over HTTPS on that same LAN IP.
4. Client env: LAN host + `VITE_STAGEVERIFY_EMULATOR_HTTPS=1`.

**Cloud Agent / CI has not verified a physical iPhone** — setup documentation only.

### One-time: mkcert (PC)

```bash
mkcert -install
mkdir -p .certs-isolated-dev
mkcert -key-file .certs-isolated-dev/key.pem -cert-file .certs-isolated-dev/cert.pem \
  localhost 127.0.0.1 ::1 YOUR_LAN_IP
```

Replace `YOUR_LAN_IP` (e.g. `192.168.1.50`). `.certs-isolated-dev/` is gitignored.

**Trust on iPhone:** AirDrop or email only `rootCA.pem` from `mkcert -CAROOT` → install profile → Settings → General → About → **Certificate Trust Settings** → enable full trust. **Never** share `rootCA-key.pem`.

**Remove trust after testing:** Settings → General → VPN & Device Management → remove the mkcert profile → Certificate Trust Settings → disable trust for that root.

### Start phone workflow (three terminals)

Assume PC LAN IP `192.168.1.50`.

**Terminal A — emulators (loopback):**

```bash
npm run emulators:isolated-test
```

**Terminal B — TLS proxy (LAN IP only):**

```bash
export STAGEVERIFY_ISOLATED_LAN_BIND=192.168.1.50
npm run proxy:isolated-emulators
```

**Terminal C — Vite (HTTPS on LAN IP):**

```bash
export VITE_STAGEVERIFY_EMULATOR_HOST=192.168.1.50
export VITE_STAGEVERIFY_EMULATOR_HTTPS=1
export STAGEVERIFY_ISOLATED_DEV_HTTPS=1
export STAGEVERIFY_ISOLATED_DEV_BIND_HOST=192.168.1.50
npm run dev:isolated-test
```

On iPhone Safari:

`https://192.168.1.50:5173/stageverify/`

Allow inbound **private LAN** only on the PC firewall for ports **5173**, **5001**, **8080**, **9099** (proxy + Vite).

If HTTPS or the proxy is not running, the app **fails closed** at boot (LAN host without `VITE_STAGEVERIFY_EMULATOR_HTTPS=1`) or shows the insecure-origin banner on plain HTTP.

## Env reference

| Variable | When | Purpose |
|----------|------|---------|
| `VITE_STAGEVERIFY_ISOLATED_TEST` | Always in isolated mode | `1` in `.env.isolated-test` |
| `VITE_STAGEVERIFY_EMULATOR_HOST` | Always in isolated mode | `127.0.0.1` on PC; **LAN IP** on phone |
| `VITE_STAGEVERIFY_EMULATOR_HTTPS` | Phone / HTTPS proxy | `1` — SDK + raw callables use `https://` to emulator host |
| `STAGEVERIFY_ISOLATED_LAN_BIND` | Proxy | Private LAN IPv4 for `proxy:isolated-emulators` only |
| `STAGEVERIFY_ISOLATED_DEV_HTTPS` | Vite | `1` + mkcert files → HTTPS dev server |
| `STAGEVERIFY_ISOLATED_DEV_BIND_HOST` | Vite | Bind dev server to LAN IP (not `0.0.0.0`) |

## Offline validation

```bash
npm run test:isolated-test-config
npm run test:isolated-iphone-workflow
npm run test:isolated-emulator-network
```

## Rollback

Use normal dev/build scripts without `--mode isolated-test`; no deploy or rules changes are involved.