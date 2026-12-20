import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { devSecurityHeaders, renderHeadersFile, securityHeaders } from "./shared/security.ts";

const root = fileURLToPath(new URL(".", import.meta.url));

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

/** Writes the precache list into dist/sw.js and the API origin into dist/_headers. */
function hearthPwa(apiOrigin: string | undefined): Plugin {
  let outDir = join(root, "dist");
  return {
    name: "hearth-pwa",
    apply: "build",
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const skip = new Set(["sw.js", "_headers"]);
      const files = listFiles(outDir)
        .map((path) => relative(outDir, path).split("\\").join("/"))
        // Only the latin font subsets are precached; other subsets load on demand.
        .filter((name) => !skip.has(name) && !/-(cyrillic|vietnamese)(-ext)?-/.test(name))
        .sort();
      const hash = createHash("sha256");
      for (const name of files) hash.update(name).update(readFileSync(join(outDir, name)));
      const swPath = join(outDir, "sw.js");
      const sw = readFileSync(swPath, "utf8")
        .replace("__BUILD_ID__", hash.digest("hex").slice(0, 12))
        .replace("/*__PRECACHE__*/ []", JSON.stringify(files.map((name) => `/${name}`)));
      writeFileSync(swPath, sw);
      if (apiOrigin) {
        writeFileSync(join(outDir, "_headers"), renderHeadersFile(apiOrigin));
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, "");
  const apiOrigin = env.VITE_API_URL ? new URL(env.VITE_API_URL).origin : undefined;
  const apiTarget = `http://127.0.0.1:${env.PORT || "8787"}`;
  const proxy = { "/api": { target: apiTarget } };

  return {
    plugins: [react(), tailwindcss(), hearthPwa(apiOrigin)],
    resolve: {
      alias: {
        "@": join(root, "src"),
        "@shared": join(root, "shared"),
      },
    },
    server: { headers: devSecurityHeaders(), proxy },
    preview: { headers: securityHeaders(apiOrigin), proxy },
    build: {
      sourcemap: false,
      assetsInlineLimit: 0,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
              { name: "leaflet", test: /node_modules[\\/]leaflet[\\/]/ },
              { name: "zod", test: /node_modules[\\/]zod[\\/]/ },
            ],
          },
        },
      },
    },
  };
});
