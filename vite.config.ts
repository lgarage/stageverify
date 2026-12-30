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

export default defineConfig(({ mode }) => {
  const isolatedTest = mode === "isolated-test";
  const isolatedHttps = isolatedTest ? loadIsolatedDevHttps() : undefined;
  const isolatedHost = { host: true as const, ...(isolatedHttps ? { https: isolatedHttps } : {}) };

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
