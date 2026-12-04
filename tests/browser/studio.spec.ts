import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const screenshotDirectory = process.env.BROWSER_SCREENSHOT_DIR;
const fixture = join(process.cwd(), "public", "example-coffee.webp");

async function screenshotAt(page: Page, project: string, state: string, positions = [0]) {
  if (!screenshotDirectory) return;
  await mkdir(screenshotDirectory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  for (const position of positions) {
    await page.evaluate((percent) => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo({ top: max * percent / 100, behavior: "instant" });
    }, position);
    await page.screenshot({
      path: join(screenshotDirectory, `${project}-${state}-${String(position).padStart(2, "0")}.png`),
      animations: "disabled",
    });
  }
}

test("从真实浏览器上传、生成、编辑、重生成、筛选并删除", async ({ page, context }, testInfo) => {
  const project = testInfo.project.name;
  const editedTitle = "山野手冲风味记录";
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const unexpectedErrors: string[] = [];
  page.on("pageerror", (error) => unexpectedErrors.push(error.message));

  await page.goto("/studio");
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("heading", { name: "内容创作工作台" })).toBeVisible();
  await expect(page.getByText("Mock 演示模式")).toBeVisible();
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).resolves.toBe(true);
  await expect(page.getByRole("button", { name: "生成文案" })).toBeInViewport({ ratio: 0.99 });
  await screenshotAt(page, project, "studio", [0, 25, 50, 100]);

  await page.getByRole("button", { name: "生成文案" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "请填写内容描述" })).toBeVisible();
  await expect(page.getByLabel("内容描述")).toBeFocused();

  const supplemental = page.locator("summary").filter({ hasText: "补充要求" });
  const supplementalInput = page.getByRole("textbox", { name: "补充要求", exact: true });
  await supplemental.click();
  await supplementalInput.fill("控制篇幅，使用简洁语气。");
  await supplemental.click();
  await expect(supplementalInput).not.toBeVisible();

  const initialChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "上传产品图片", exact: true }).click();
  await (await initialChooser).setFiles(fixture);
  await expect(page.getByRole("button", { name: "预览 example-coffee.webp" })).toBeVisible();
  await page.getByRole("button", { name: "预览 example-coffee.webp" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const alternate = await sharp(fixture).extract({ left: 260, top: 120, width: 430, height: 490 }).resize(500).png().toBuffer();
  await page.getByRole("button", { name: "图片操作 example-coffee.webp" }).click();
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "替换图片" }).click();
  await (await fileChooser).setFiles({ name: "alternate.png", mimeType: "image/png", buffer: alternate });
  await expect(page.getByRole("button", { name: "预览 alternate.png" })).toBeVisible();
  const addChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "添加图片" }).click();
  await (await addChooser).setFiles(fixture);
  await expect(page.getByRole("button", { name: "预览 example-coffee.webp" })).toBeVisible();
  await page.getByRole("button", { name: "图片操作 example-coffee.webp" }).click();
  await page.getByRole("menuitem", { name: "向前移动" }).click();
  await expect(page.locator(".asset-preview").first()).toHaveAccessibleName("预览 example-coffee.webp");

  await page.getByRole("button", { name: "载入示例" }).click();
  await expect(page.getByLabel("内容描述")).toHaveValue(/山野拼配/);
  await expect(page.getByRole("radio", { name: "小红书" })).toBeChecked();
  await page.getByRole("button", { name: "生成文案" }).click();
  await expect(page.getByRole("tab", { name: "专业可信" })).toBeVisible();
  await expect(page.getByText("Mock 演示文案", { exact: true })).toBeVisible();
  if (project === "mobile") {
    await page.getByRole("button", { name: "查看生成结果" }).click();
    await expect(page.getByRole("heading", { name: "生成结果" })).toBeInViewport();
  }
  const title = page.locator(".copy-preview h3");
  const firstTitle = await title.textContent();
  await page.getByRole("tab", { name: "自然分享" }).click();
  await expect(title).not.toHaveText(firstTitle ?? "");
  await page.getByRole("tab", { name: "营销转化" }).click();
  await expect(title).not.toHaveText(firstTitle ?? "");
  await page.getByRole("tab", { name: "专业可信" }).click();

  await page.getByRole("button", { name: "编辑", exact: true }).click();
  await page.getByLabel("标题", { exact: true }).fill(editedTitle);
  await page.getByRole("textbox", { name: "正文", exact: true }).fill("轻一些的烘焙，保留柑橘与白桃的风味。适合喜欢清爽手冲的朋友。");
  await page.getByLabel("话题标签", { exact: true }).fill("手冲咖啡, 浅烘豆");
  await page.getByRole("button", { name: "保存修改" }).click();
  await expect(page.getByText("已保存到历史")).toBeVisible();
  await expect(title).toHaveText(editedTitle);
  await page.getByRole("button", { name: "复制文案", exact: true }).click();
  await expect(page.getByText("已复制文案")).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("【Mock 演示文案】");

  await page.getByRole("tab", { name: "自然分享" }).click();
  await page.route("**/regenerate", (route) => route.fulfill({
    status: 503, json: { error: { code: "AI_NOT_CONFIGURED", message: "模型暂不可用，请重试。" } },
  }));
  await page.getByRole("button", { name: "重新生成当前版本" }).click();
  await expect(page.getByRole("region", { name: "生成结果" }).getByRole("alert")).toHaveText("模型暂不可用，请重试。");
  await page.unroute("**/regenerate");
  const regenerated = page.waitForResponse((response) => response.url().endsWith("/regenerate") && response.request().method() === "POST");
  await page.getByRole("button", { name: "重新生成当前版本" }).click();
  expect((await regenerated).ok()).toBe(true);
  await expect(page.getByRole("tab", { name: "专业可信" })).toBeEnabled();
  await page.getByRole("tab", { name: "专业可信" }).click();
  await expect(title).toHaveText(editedTitle);

  await page.getByRole("tab", { name: "自然分享" }).click();
  await screenshotAt(page, project, "result", [0, 25, 50, 100]);

  await page.getByRole("link", { name: "历史记录", exact: true }).click();
  await expect(page.getByRole("heading", { name: "历史记录", exact: true })).toBeVisible();
  await expect(page.getByText(editedTitle, { exact: true })).toBeVisible();
  await screenshotAt(page, project, "history");
  await page.getByLabel("按平台筛选").selectOption("douyin");
  await expect(page.getByText("该平台暂无记录")).toBeVisible();
  await page.getByLabel("按平台筛选").selectOption("xiaohongshu");
  await page.getByRole("button", { name: editedTitle, exact: true }).click();
  await expect(page.getByRole("dialog", { name: "文案详情" })).toBeVisible();
  await page.getByRole("link", { name: "再次编辑" }).click();
  await expect(page).toHaveURL(/\/studio\?id=/);
  await page.reload();
  await expect(title).toHaveText(editedTitle);

  const allRegenerated = page.waitForResponse((response) => response.url().endsWith("/regenerate") && response.request().method() === "POST");
  await page.getByRole("button", { name: "重生成全部" }).click();
  expect((await allRegenerated).ok()).toBe(true);
  await expect(title).not.toHaveText(editedTitle);
  const newTitle = await title.textContent();
  expect(newTitle).toBeTruthy();
  await page.getByRole("link", { name: "历史记录", exact: true }).click();
  await page.getByRole("button", { name: `删除 ${newTitle}`, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "删除记录" }).click();
  await expect(page.getByText("还没有历史文案")).toBeVisible();

  await page.getByRole("link", { name: "模型设置", exact: true }).click();
  await page.getByRole("button", { name: "测试连接" }).click();
  await expect(page.getByRole("status")).toContainText(/演示|Mock/);
  await screenshotAt(page, project, "settings");
  expect(unexpectedErrors).toEqual([]);
});
