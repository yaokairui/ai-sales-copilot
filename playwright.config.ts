import { defineConfig, devices } from "@playwright/test";

const port = process.env.BROWSER_TEST_PORT ?? "3211";
const dataDir = process.env.BROWSER_TEST_DATA_DIR;
if (!dataDir) throw new Error("请通过 pnpm test:browser 运行隔离的浏览器验收。");

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: process.env.BROWSER_CHROME_CHANNEL ? { channel: process.env.BROWSER_CHROME_CHANNEL } : undefined,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 412, height: 860 }, deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: `pnpm start --port ${port}`,
    url: `http://127.0.0.1:${port}/api/health/ai`,
    reuseExistingServer: false,
    env: {
      DATA_DIR: dataDir,
      AI_PROVIDER: "deepseek",
      AI_MOCK_ENABLED: "1",
      DEEPSEEK_API_KEY: "",
      DEEPSEEK_MODEL: "deepseek-flash",
      DEEPSEEK_VISION_MODEL: "deepseek-flash",
      OPENAI_API_KEY: "",
    },
  },
});
