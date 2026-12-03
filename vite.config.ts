import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL("./src/web", import.meta.url)),
  base: "./",
  build: {
    target: "es2022",
    outDir: fileURLToPath(
      new URL(mode === "nui" ? "./dist/web" : "./.preview", import.meta.url),
    ),
    emptyOutDir: true,
  },
  optimizeDeps: { include: ["@effect/ui", "@effect/ui/html", "effect"] },
}));
