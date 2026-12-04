import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
if (!existsSync("out/index.html")) {
  const build = spawn("npm", ["run", "build"], { stdio: "inherit" });
  const code = await new Promise((r) => build.on("exit", r));
  if (code) process.exit(code);
}
const server = spawn(
  process.execPath,
  ["--env-file-if-exists=.env", "server/main.mjs"],
  { stdio: "inherit" },
);
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => server.kill(sig));
server.on("exit", (code) => process.exit(code || 0));
