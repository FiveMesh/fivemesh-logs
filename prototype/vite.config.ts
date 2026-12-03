import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  base: "./",
  publicDir: fileURLToPath(new URL("../src/web/public", import.meta.url)),
  build: { target: "es2022", outDir: mode === "nui" ? "dist-nui" : "dist" },
  optimizeDeps: { include: ["@effect/ui", "@effect/ui/html", "effect"] },
}));
