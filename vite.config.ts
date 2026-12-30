import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const pkg = JSON.parse(readFileSync("./package.json", "utf-8")) as {
  version: string;
};

/** Drops index.html production CF warmup (hits live cloudfunctions.net) in isolated test mode. */
function stripProductionCfWarmupPlugin(): Plugin {
  return {
    name: "stageverify-isolated-test-strip-prod-warmup",
    transformIndexHtml(html) {
      const marker = 'window.__svVendorCfWarmupAt = Date.now();';
      const start = html.indexOf(marker);
      if (start < 0) return html;
      const scriptOpen = html.lastIndexOf("<script>", start);
      const scriptClose = html.indexOf("</script>", start);
      if (scriptOpen < 0 || scriptClose < 0) return html;
      return `${html.slice(0, scriptOpen)}${html.slice(scriptClose + "</script>".length)}`;
    },
  };
}

const ISOLATED_DEV_CERT_DIR = ".certs-isolated-dev";

function loadIsolatedDevHttps():
  | { key: Buffer; cert: Buffer }
  | undefined {
  if (process.env.STAGEVERIFY_ISOLATED_DEV_HTTPS !== "1") {
    return undefined;
  }
  const keyPath = join(ISOLATED_DEV_CERT_DIR, "key.pem");
  const certPath = join(ISOLATED_DEV_CERT_DIR, "cert.pem");
  if (!existsSync(keyPath) || !existsSync(certPath)) {
    throw new Error(
      "STAGEVERIFY_ISOLATED_DEV_HTTPS=1 but missing .certs-isolated-dev/key.pem or cert.pem " +
        "(see docs/isolated-frontend-test-build.md — iPhone HTTPS).",
    );
  }
  return {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
  };
}

function resolveIsolatedDevBindHost(): string | boolean {
  const explicit = (process.env.STAGEVERIFY_ISOLATED_DEV_BIND_HOST ?? "").trim();
  if (explicit) {
    if (explicit === "0.0.0.0" || explicit === "::") {
      throw new Error(
        "STAGEVERIFY_ISOLATED_DEV_BIND_HOST must be a specific private LAN IPv4 or 127.0.0.1 — not a wildcard.",
      );
    }
  if (/\b(stageverify-db|googleapis\.com|cloudfunctions\.net)\b/i.test(explicit)) {
      throw new Error(
        "STAGEVERIFY_ISOLATED_DEV_BIND_HOST refused: must be loopback or private LAN, not live Firebase.",
      );
    }
    if (
      explicit !== "127.0.0.1" &&
      explicit !== "localhost" &&
      !/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(explicit) &&
      !/^192\.168\.\d{1,3}\.\d{1,3}$/.test(explicit) &&
      !/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(explicit) &&
      !/^169\.254\.\d{1,3}\.\d{1,3}$/.test(explicit)
    ) {
      throw new Error(
        "STAGEVERIFY_ISOLATED_DEV_BIND_HOST refused: must be loopback or RFC1918/link-local IPv4.",
      );
    }
    return explicit;
  }
  if (process.env.STAGEVERIFY_ISOLATED_DEV_HTTPS === "1") {
    const lan = (process.env.VITE_STAGEVERIFY_EMULATOR_HOST ?? "").trim();
    if (lan && lan !== "127.0.0.1" && lan !== "localhost") {
      return lan;
    }
  }
  return "127.0.0.1";
}

export default defineConfig(({ mode }) => {
  const isolatedTest = mode === "isolated-test";
  const isolatedHttps = isolatedTest ? loadIsolatedDevHttps() : undefined;
  const bindHost = isolatedTest ? resolveIsolatedDevBindHost() : undefined;
  const isolatedHost = isolatedTest
    ? { host: bindHost, ...(isolatedHttps ? { https: isolatedHttps } : {}) }
    : undefined;

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(isolatedTest ? [stripProductionCfWarmupPlugin()] : []),
    ],
    base: "/stageverify/",
    build: {
      outDir: isolatedTest ? "dist-isolated" : "dist",
    },
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
    server: isolatedTest ? isolatedHost : undefined,
    preview: isolatedTest ? isolatedHost : undefined,
  };
});
