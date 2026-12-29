import { defineConfig } from "vite";
import webExtension from "vite-plugin-web-extension";

export default defineConfig({
  // leftovers in dist/ would end up in the store zip
  build: { emptyOutDir: true },
  plugins: [
    webExtension({
      manifest: "./manifest.json",
      disableAutoLaunch: true,
      additionalInputs: ["src/classify/classify.html"],
    }),
  ],
});
