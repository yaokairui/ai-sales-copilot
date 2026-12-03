import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dataDir = await mkdtemp(join(tmpdir(), "sales-copilot-browser-"));
const runner = fileURLToPath(new URL("../node_modules/@playwright/test/cli.js", import.meta.url));

try {
  const status = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [runner, "test", ...process.argv.slice(2)], {
      stdio: "inherit",
      env: { ...process.env, BROWSER_TEST_DATA_DIR: dataDir },
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
  process.exitCode = status;
} catch (error) {
  console.error("无法运行浏览器验收。", error);
  process.exitCode = 1;
} finally {
  await rm(dataDir, { recursive: true, force: true, maxRetries: 3 }).catch((error) => {
    console.error(`无法清理浏览器验收目录 ${dataDir}。`, error);
    process.exitCode = 1;
  });
}
