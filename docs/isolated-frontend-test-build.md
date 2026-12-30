# Isolated frontend test build (local emulators only)

Use this mode when Dan needs a **safe** StageVerify UI build that never talks to live `stageverify-db` Firebase. It is opt-in via Vite mode `isolated-test`; normal `npm run dev` / production gh-pages behavior is unchanged.

## What it does

- Uses fictitious project id `demo-stageverify-isolated` (not `stageverify-db`).
- Connects **Auth**, **Firestore**, and **Cloud Functions** SDK clients to local emulators before any use.
- Routes **raw `fetch` callables** (vendor PIN, pickup token, phase-2 HTTP clients) to the Functions emulator HTTP surface.
- **Disables** automatic `seedFirestore()` in dev.
- **Strips** `index.html` production CF warmup pings (those hit live `cloudfunctions.net`).
- **Refuses to boot** if isolated mode is on but `VITE_STAGEVERIFY_EMULATOR_HOST` is missing, malformed, a public internet host, or a live Firebase hostname. Allowed values: `localhost`, loopback (`127.x`), or private/LAN IPv4 (`10.x`, `172.16–31.x`, `192.168.x`, link-local `169.254.x`).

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

   This uses project id `demo-stageverify-isolated` to match the frontend bundle (not live `stageverify-db`).

   Ports match `firebase.json`: Auth `9099`, Firestore `8080`, Functions `5001`.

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

## iPhone on the same Wi‑Fi (no phone localhost)

The phone cannot use `127.0.0.1` on the PC. Use the PC’s **LAN IP** for emulator HTTP + Vite:

1. Find the PC LAN IP (e.g. `192.168.1.50`).
2. Copy `.env.isolated-test.local` (gitignored) or export before starting Vite:

   ```bash
   export VITE_STAGEVERIFY_EMULATOR_HOST=192.168.1.50
   npm run dev:isolated-test
   ```

   `dev:isolated-test` enables `server.host: true` so Vite listens on all interfaces.

3. On the iPhone Safari, open:

   `http://192.168.1.50:5173/stageverify/`

4. Ensure the PC firewall allows inbound **5173** (Vite) and **5001/8080/9099** (emulators) from the LAN.

5. **Cloud Agent / CI has not verified a physical device** — this is setup documentation only.

## Env reference

| Variable | Required in isolated mode | Purpose |
|----------|---------------------------|---------|
| `VITE_STAGEVERIFY_ISOLATED_TEST` | `1` / `true` | Enables isolated mode (set in `.env.isolated-test`). |
| `VITE_STAGEVERIFY_EMULATOR_HOST` | **Yes** | Hostname/IP for all emulators and HTTP callables (`127.0.0.1` or PC LAN IP). |

## Offline validation

```bash
npm run test:isolated-test-config
```

## Rollback

Use normal dev/build scripts without `--mode isolated-test`; no deploy or rules changes are involved.