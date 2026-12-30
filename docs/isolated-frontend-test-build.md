# Isolated frontend test build (local emulators only)

Use this mode when Dan needs a **safe** StageVerify UI build that never talks to live `stageverify-db` Firebase. It is opt-in via Vite mode `isolated-test`; normal `npm run dev` / production gh-pages behavior is unchanged.

## What it does

- Uses fictitious project id `demo-stageverify-isolated` (not `stageverify-db`).
- Connects **Auth**, **Firestore**, and **Cloud Functions** SDK clients to local emulators before any use.
- Routes **raw `fetch` callables** (vendor PIN, pickup token, phase-2 HTTP clients) to the Functions emulator HTTP surface.
- **Disables** automatic `seedFirestore()` in dev.
- **Strips** `index.html` production CF warmup pings (those hit live `cloudfunctions.net`).
- **Refuses to boot** if isolated mode is on but `VITE_STAGEVERIFY_EMULATOR_HOST` is missing, malformed, a public internet host, or a live Firebase hostname. Allowed values: `localhost`, loopback (`127.x`), or private/LAN IPv4 (`10.x`, `172.16–31.x`, `192.168.x`, link-local `169.254.x`).
- **Demo scan QRs** (`#/demo/vendor-scan`, `#/demo/pickup-scan`) encode the **current app origin** in isolated mode — never production gh-pages.
- Shows a **top banner** on phone when the page is not a [secure context](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts) (plain HTTP on a LAN IP). PIN / `crypto.subtle` flows need HTTPS on the phone.

## Prerequisites (PC)

1. Install deps: `npm ci` and `npm ci --prefix functions`.
2. **JDK 25+** for `firebase-tools` 16.x (Firestore emulator). Ubuntu example:

   ```bash
   sudo apt-get install -y openjdk-25-jdk-headless
   export JAVA_HOME=/usr/lib/jvm/java-25-openjdk-amd64
   ```

   Without Java 25, `npm run emulators:isolated-test` exits with  
   `firebase-tools no longer supports Java version before 25`.
3. Build functions for the emulator: `npm run build:functions`.
4. Start emulators (separate terminal; **do not** use `npm run dev` for ordinary dev in this workflow):

   ```bash
   npm run emulators:isolated-test
   ```

   This uses project id `demo-stageverify-isolated`, listens on **`0.0.0.0`** so a phone on the same Wi‑Fi can reach Auth `9099`, Firestore `8080`, and Functions `5001` via your PC LAN IP (not the public internet — keep the PC firewall scoped to private networks).

5. Seed emulator data with existing **script** tests/fixtures as needed (e.g. `npm run test:pickup-authority` seeds via emulators). **Do not** run `seedFirestore` or live `cleanup:demo-data` against production.

**Cursor Cloud Agent:** same commands from the repo root; install global `firebase-tools` if missing. There is **no** shareable LAN URL for iPhone smoke from the VM — use the PC Wi‑Fi steps below. On-VM browser smoke uses `http://127.0.0.1:5173/stageverify/` only.

## Run on the development PC

```bash
npm run dev:isolated-test
```

Open:

`http://127.0.0.1:5173/stageverify/`

Hash routes work as usual, e.g. `http://127.0.0.1:5173/stageverify/#/receive`.

Isolated builds write to `dist-isolated/` (production `npm run build` still uses `dist/`).

### Static preview build (optional)

```bash
npm run build:isolated-test
npm run preview:isolated-test
```

Then open `http://127.0.0.1:4173/stageverify/` (default Vite preview port).

## iPhone on the same Wi‑Fi (secure context + reachable emulators)

The phone cannot use `127.0.0.1` on the PC. You need **both**:

1. **LAN-reachable emulators** — `npm run emulators:isolated-test` binds `0.0.0.0` (see above). Set `VITE_STAGEVERIFY_EMULATOR_HOST` to your PC’s **LAN IP** (not `127.0.0.1`) so the phone’s browser talks to emulators on the PC.
2. **HTTPS for the Vite app** — Safari on a phone treats `http://192.168.x.x` as **not** a secure context. Vendor PIN hashing and other crypto will fail on plain HTTP. Use HTTPS below.

### One-time: local TLS cert (PC)

Example with [mkcert](https://github.com/FiloSottile/mkcert) (install on the PC):

```bash
mkcert -install
mkdir -p .certs-isolated-dev
mkcert -key-file .certs-isolated-dev/key.pem -cert-file .certs-isolated-dev/cert.pem \
  localhost 127.0.0.1 ::1 YOUR_LAN_IP
```

Replace `YOUR_LAN_IP` with the address from `ipconfig` / `hostname -I` (e.g. `192.168.1.50`). The `.certs-isolated-dev/` folder is gitignored.

**Trust on iPhone:** AirDrop or email `rootCA.pem` from mkcert’s CAROOT (`mkcert -CAROOT`) → install the profile → Settings → General → About → Certificate Trust Settings → enable full trust for that root. Until the cert is trusted, Safari may block the dev server.

### Start isolated dev for phone testing

1. Find the PC LAN IP (e.g. `192.168.1.50`).
2. Export env and enable HTTPS **before** starting Vite:

   ```bash
   export VITE_STAGEVERIFY_EMULATOR_HOST=192.168.1.50
   export STAGEVERIFY_ISOLATED_DEV_HTTPS=1
   npm run dev:isolated-test
   ```

   `dev:isolated-test` enables `server.host: true` so Vite listens on all interfaces. With `STAGEVERIFY_ISOLATED_DEV_HTTPS=1`, Vite serves **HTTPS** using `.certs-isolated-dev/*.pem`.

3. On iPhone Safari, open (use **https**, not http):

   `https://192.168.1.50:5173/stageverify/`

4. Ensure the PC firewall allows inbound **5173** (Vite) and **5001 / 8080 / 9099** (emulators) from the **private** LAN only.

5. If you must use plain HTTP on a LAN IP, the app shows a banner that PIN/crypto will not work until HTTPS is configured.

6. **Cloud Agent / CI has not verified a physical device** — this is setup documentation only.

## Env reference

| Variable | Required in isolated mode | Purpose |
|----------|---------------------------|---------|
| `VITE_STAGEVERIFY_ISOLATED_TEST` | `1` / `true` | Enables isolated mode (set in `.env.isolated-test`). |
| `VITE_STAGEVERIFY_EMULATOR_HOST` | **Yes** | Hostname/IP for all emulators and HTTP callables (`127.0.0.1` on PC only; **LAN IP** when testing from a phone). |
| `STAGEVERIFY_ISOLATED_DEV_HTTPS` | Phone HTTPS | Set to `1` with mkcert files in `.certs-isolated-dev/` to serve HTTPS in isolated dev/preview. |

## Offline validation

```bash
npm run test:isolated-test-config
npm run test:isolated-iphone-workflow
```

## Rollback

Use normal dev/build scripts without `--mode isolated-test`; no deploy or rules changes are involved.