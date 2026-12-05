import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, symlinkSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const automatic = process.argv.includes("--pull-request-only");

if (!automatic || process.env.GITHUB_EVENT_NAME === "pull_request") {
  const link = join(root, "node_modules", "@vitest", "coverage-istanbul");
  const target = join(root, "tools", "coverage", "node_modules", "@vitest", "coverage-istanbul");
  let created = false;
  const run = (args) => {
    const result = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit", timeout: 120_000 });
    if (result.error || result.status !== 0) throw result.error ?? new Error("Coverage command exited unsuccessfully.");
  };
  try {
    if (!process.env.npm_execpath) throw new Error("Run this report with npm run test:coverage.");
    run([process.env.npm_execpath, "--prefix", "tools/coverage", "ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
    if (!existsSync(link)) {
      symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
      created = true;
    }
    run(["node_modules/vitest/vitest.mjs", "run", "--config", "vitest.coverage.config.mts", "--environment", "jsdom", "--coverage"]);
  } catch (error) {
    console.warn("Coverage report unavailable:", error.message);
    if (!automatic) process.exitCode = 1;
  } finally {
    if (created && lstatSync(link).isSymbolicLink()) unlinkSync(link);
  }
}
