import { readFileSync } from "node:fs";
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

export default defineConfig(({ mode }) => {
  const isolatedTest = mode === "isolated-test";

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
    server: isolatedTest
      ? {
          host: true,
        }
      : undefined,
    preview: isolatedTest
      ? {
          host: true,
        }
      : undefined,
  };
});
