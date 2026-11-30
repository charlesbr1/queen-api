import { rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const name = process.argv[2];
if (!["queen-client", "queen-server", "queen-commons"].includes(name)) {
  throw new Error("Unknown Queen package");
}
const directory = new URL(`./${name}/`, import.meta.url);
rmSync(new URL("dist/", directory), { recursive: true, force: true });
const result = spawnSync(process.execPath, [
  fileURLToPath(new URL("../node_modules/tsc7/bin/tsc", import.meta.url)),
  "-p", "tsconfig.json",
], { cwd: fileURLToPath(directory), stdio: "inherit" });
if (result.error) throw result.error;
rmSync(new URL("dist/.tsbuildinfo", directory), { force: true });
process.exitCode = result.status ?? 1;
