import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

function kaizenPwa() {
  return {
    name: "kaizen-pwa",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const generatedFiles = Object.values(bundle)
        .map((output) => output.fileName)
        .filter((fileName) => !fileName.endsWith(".map"));
      const precacheFiles = [
        ".",
        "index.html",
        "manifest.webmanifest",
        "kaizen-icon.svg",
        "icon-192.png",
        "icon-512.png",
        ...generatedFiles,
      ];
      const uniquePrecacheFiles = [...new Set(precacheFiles)];
      const template = readFileSync(
        new URL("./src/kaizen-sw.js", import.meta.url),
        "utf8",
      );
      const fingerprint = createHash("sha256")
        .update(template)
        .update("\0")
        .update(
          Object.values(bundle)
            .map((output) =>
              output.type === "chunk"
                ? `${output.fileName}:${output.code}`
                : `${output.fileName}:${String(output.source)}`,
            )
            .join("|"),
        )
        .digest("hex")
        .slice(0, 12);
      const source = template
        .replace("__KAIZEN_CACHE_VERSION__", fingerprint)
        .replace("__KAIZEN_PRECACHE_MANIFEST__", JSON.stringify(uniquePrecacheFiles));

      this.emitFile({
        type: "asset",
        fileName: "kaizen-sw.js",
        source,
      });
    },
  };
}

const hosted = Boolean(process.env.KAIZEN_VERCEL_BUILD || process.env.VERCEL || process.env.VERCEL_ENV);
const offlinePreview = hosted && process.env.VERCEL_ENV !== "production";

const revision = offlinePreview && process.env.KAIZEN_TEST_REV;
const testOrigin = "https://botimqgumvrmpvfdtaqj.supabase.co";
const clientKey = process.env.KAIZEN_TEST_PUBLIC_KEY;
if (revision && (!/^[1-9]\d{0,8}$/.test(revision) || !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(clientKey))) {
  throw new Error("Invalid isolated build configuration");
}

export default defineConfig({
  define: revision ? {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(testOrigin),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(clientKey),
    "import.meta.env.KAIZEN_TEST_REV": revision,
  } : { "import.meta.env.KAIZEN_TEST_REV": "0" },
  envPrefix: offlinePreview ? [] : "VITE_",
  plugins: [
    react(),
    kaizenPwa(),
    offlinePreview && {
      name: "kaizen-offline-preview",
      transformIndexHtml() {
        return [{
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: revision
            ? "connect-src 'self' " + testOrigin + " " + testOrigin.replace("https:", "wss:")
            : "connect-src 'self'" },
          injectTo: "head-prepend",
        }];
      },
    },
  ],
});
