import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build } from "esbuild";

const outputDirectory = await mkdtemp(join(tmpdir(), "fivemesh-logs-tests-"));

try {
  const testFiles = (await readdir("tests")).filter((file) => file.endsWith(".test.ts") && file !== "viewer-model.test.ts").sort();
  await build({
    bundle: true,
    entryPoints: testFiles.map((file) => join("tests", file)),
    format: "esm",
    logLevel: "silent",
    outdir: outputDirectory,
    outExtension: { ".js": ".mjs" },
    platform: "node",
    target: ["node20"],
  });
  const outputFiles = testFiles.map((file) => join(outputDirectory, file.replace(/\.ts$/, ".mjs")));
  const result = spawnSync(process.execPath, ["--test", ...outputFiles], {
    stdio: "inherit",
  });
  process.exitCode = result.status ?? 1;
} finally {
  await rm(outputDirectory, { force: true, recursive: true });
}
