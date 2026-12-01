import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const fontDirectory = new URL("./", import.meta.resolve("@xcss/web/web-fonts/OFL.txt"));
const mountModule = fileURLToPath(new URL("./src/main.tsx", import.meta.url));
// The server compares the original browser Host and Origin on write requests.
const backend = { target: "http://127.0.0.1:8081", changeOrigin: false };

export default defineConfig({
  build: {
    manifest: true,
    license: { fileName: "assets/THIRD_PARTY_LICENSES.md" },
    modulePreload: {
      resolveDependencies(filename, dependencies) {
        // WebKit can retain a failed editor self-preload through a document reload.
        return filename.startsWith("assets/ArticleEditor-")
          ? dependencies.filter(dependency => dependency !== filename)
          : dependencies;
      },
    },
  },
  plugins: [
    react(),
    {
      name: "blog-assets",
      transformIndexHtml: {
        order: "post",
        handler(_html, { bundle }) {
          const mount = Object.values(bundle ?? {}).find(
            (entry) => entry.type === "chunk" && entry.facadeModuleId === mountModule,
          );
          // Every route uses the mount module. Load it early while bootstrap owns error recovery.
          return mount ? [{
            tag: "link",
            attrs: { rel: "modulepreload", href: `/${mount.fileName}`, crossorigin: true },
            injectTo: "head",
          }] : [];
        },
      },
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "assets/blog-assets.json",
          source:
            JSON.stringify({ format: 1, bundler: "vite", runtime: "react" }) +
            "\n",
        });
        for (const name of [
          "OFL.txt",
          "CJK-LICENSE.txt",
          "NORMAL-LICENSE.txt",
        ]) {
          this.emitFile({
            type: "asset",
            fileName: `assets/${name}`,
            source: readFileSync(new URL(name, fontDirectory)),
          });
        }
      },
    },
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": backend,
      "/media": backend,
    },
  },
});
