import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: path.resolve(__dirname),
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@domain": path.resolve(__dirname, "../src/domain"),
      "@samples": path.resolve(__dirname, "../data/sample-boms"),
    },
  },
  optimizeDeps: {
    exclude: ["@relate/relate-wasm"],
  },
  worker: {
    format: "es",
  },
  build: {
    outDir: path.resolve(__dirname, "dist"),
    emptyOutDir: true,
    target: "esnext",
  },
  server: {
    fs: {
      allow: [path.resolve(__dirname, "..")],
    },
  },
});
