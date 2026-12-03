import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  base: "./",
  publicDir: false,
  build: { target: "es2022", outDir: mode === "nui" ? "dist-nui" : "dist" },
  optimizeDeps: { include: ["@effect/ui", "@effect/ui/html", "effect"] },
}));
