import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { utils, write } from "xlsx";
import { addBusinessDays, parseCommunicationTime, shanghaiDate } from "../../src/lib/customer/time";

const screenshotDirectory = process.env.BROWSER_SCREENSHOT_DIR;
const deliveryDirectory = process.env.CUSTOMER_SCREENSHOT_DIR;

async function capture(page: Page, width: string, screen: string) {
  await expect(page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).resolves.toBe(true);
  if (!screenshotDirectory && !deliveryDirectory) return;
  await page.evaluate(() => document.fonts.ready);
  if (screenshotDirectory) {
    await mkdir(screenshotDirectory, { recursive: true });
    for (const position of [0, 25, 50, 100]) {
      await page.evaluate((percent) => {
        const max = Math.max(0, document.documentElement.scrollHeight - innerHeight);
        scrollTo({ top: max * percent / 100, behavior: "instant" });
      }, position);
      await page.screenshot({ path: join(screenshotDirectory, `${width}-${screen}-${String(position).padStart(2, "0")}.png`), animations: "disabled" });
    }
  }
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  if (deliveryDirectory) {
    await mkdir(deliveryDirectory, { recursive: true });
    await page.screenshot({ path: join(deliveryDirectory, `${width}-${screen}.png`), animations: "disabled", fullPage: true });
  }
}

async function create(request: APIRequestContext, name: string, company: string) {
  const response = await request.post("/api/customers", { data: { name, company } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()).data.id as string;
}

async function communicate(request: APIRequestContext, id: string, body: string, day: number, kind = "customer") {
  const occurredAt = parseCommunicationTime(addBusinessDays(shanghaiDate(), day) + "T10:00");
  const response = await request.post(`/api/customers/${id}/messages`, { data: { body, kind, occurredAt } });
  expect(response.ok(), await response.text()).toBeTruthy();
}

function upload(page: Page, name: string, content: string | Buffer) {
  return page.getByLabel("导入文件").setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(content) });
}

async function confirmImport(page: Page) {
  await page.getByRole("button", { name: "确认导入", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "写入数据库" }).click();
  await expect(page.getByRole("status").filter({ hasText: "导入完成" })).toBeVisible();
}

test("客户资料、导入、聊天时间线、分析、跟进状态和沉睡筛选", async ({ page, request }, testInfo) => {
  test.setTimeout(75_000);
  const project = testInfo.project.name;
  const isDesktop = project === "desktop";
  const who = isDesktop ? "许闻溪" : "陆清棠";
  const dormant = isDesktop ? "林月白" : "沈知遥";
  const company = isDesktop ? "纸云咖啡实验室" : "小岛选物研究社";
  const extra = isDesktop ? "夏云岚" : "何映禾";
  const unsupported = isDesktop ? "历史附件" : "旧版记录";
  const fileContact = isDesktop ? "初岚" : "见霜";
  const sourceId = `fictional-${project}`;
  const missingName = isDesktop ? "孟初夏" : "苏见南";
  const customerReply = "下周采购 24 箱咖啡滤包，麻烦确认报价和到货周期。";
  const invalidErrors: string[] = [];
  page.on("pageerror", (error) => invalidErrors.push(error.message));

  const dormantId = await create(request, dormant, "浅川餐桌工作室");
  await communicate(request, dormantId, "采购计划需要 30 套冷萃礼盒，能先看看样品和报价吗？", -19);
  await communicate(request, dormantId, "您好，样品资料发给您。", -1, "sales");
  const missing = await create(request, missingName, "方寸零售研究社");
  await communicate(request, missing, "您好，寄给您一份资料。", -8, "sales");
  const optedOut = "演示退订客户" + (isDesktop ? "甲" : "乙");
  await communicate(request, await create(request, optedOut, "演示品牌"), "请不要再联系我。", -28);

  await page.goto("/customers");
  await expect(page.getByRole("heading", { name: "客户管理" })).toBeVisible();
  await page.getByRole("button", { name: "新建客户", exact: true }).click();
  let form = page.getByRole("dialog");
  await form.getByLabel("姓名").fill(who);
  await form.getByLabel("公司").fill(company);
  await form.getByLabel("备注").fill("仅用于浏览器验收的虚构客户。");
  await form.getByRole("button", { name: "保存客户" }).click();
  await expect(page.getByRole("status").filter({ hasText: who })).toBeVisible();
  await page.getByRole("textbox", { name: "搜索客户" }).fill(who);
  await page.getByRole("link", { name: new RegExp(who) }).click();
  await expect(page.getByRole("heading", { name: who })).toBeVisible();
  await page.getByRole("button", { name: "编辑客户" }).click();
  form = page.getByRole("dialog");
  await form.getByLabel("备注").fill("采购关注交货周期和样品规格，留待下一轮核实。");
  await form.getByRole("button", { name: "保存客户" }).click();
  await expect(page.getByText("客户资料已更新。")).toBeVisible();
  await page.getByRole("button", { name: "添加沟通" }).click();
  form = page.getByRole("dialog");
  await form.getByLabel("沟通内容").fill(customerReply);
  await form.getByRole("button", { name: "保存沟通" }).click();
  await expect(page.getByText("沟通已记录。")).toBeVisible();
  const customerPath = new URL(page.url()).pathname;
  const customerId = customerPath.split("/").at(-1)!;
  await communicate(request, customerId, "寄样时附上规格表，初步核对仓库可发货日期。", -1, "phone");
  await communicate(request, customerId, "随附本周的滤包尺寸表，请查收。", -3, "sales");
  await communicate(request, customerId, "拜访时客户确认样品需要独立包装，并提出出货标签须标明烘焙批次。", -4, "visit");
  await communicate(request, customerId, "我们打算先确认规格，再讨论采购量。", -7);
  await page.reload();
  await page.getByRole("button", { name: "分析客户", exact: true }).click();
  await expect(page.getByRole("dialog").getByText(/配置的模型服务商/)).toBeVisible();
  await page.getByRole("button", { name: "同意并分析" }).click();
  await expect(page.getByText("分析已保存，跟进建议待确认。")).toBeVisible();
  await expect(page.getByText("原始证据")).toBeVisible();
  const evidence = page.locator("details").filter({ has: page.locator("summary").filter({ hasText: "原始证据" }) });
  await expect(evidence.getByText(customerReply, { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "沟通时间线" }).getByText(customerReply, { exact: true })).toBeVisible();
  await expect(page.getByText(/推算为 .*需人工确认/)).toBeVisible();
  await capture(page, project, "customer-detail");

  await page.getByRole("link", { name: "跟进任务", exact: true }).click();
  const task = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: new RegExp(who) }) });
  await expect(task.getByText("跟进采购进展")).toBeVisible();
  await task.getByText("推荐话术").click();
  await capture(page, project, "customer-follow-ups");
  await task.getByRole("button", { name: "确认加入待办" }).click();
  form = page.getByRole("dialog");
  await form.getByLabel("跟进日期").fill(shanghaiDate());
  await form.getByLabel("推荐话术").fill("您好，方便核对一下样品到货安排吗？");
  await form.getByRole("button", { name: "确认加入待办" }).click();
  await expect(page.getByText("确认加入待办成功。")).toBeVisible();
  await page.getByRole("button", { name: "今日待跟进" }).click();
  await task.getByRole("button", { name: "延期任务" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "延期任务" }).click();
  await expect(page.getByText("延期任务成功。")).toBeVisible();
  await page.getByRole("button", { name: "即将到期" }).click();
  await task.getByRole("button", { name: "完成任务" }).click();
  await expect(page.getByText("完成任务成功。")).toBeVisible();
  await page.getByRole("button", { name: "已完成", exact: true }).click();
  await expect(task.getByText("跟进采购进展")).toBeVisible();

  await page.getByRole("link", { name: "沉睡客户", exact: true }).click();
  const sleepyCard = page.getByRole("article").filter({ has: page.getByRole("link", { name: new RegExp(dormant) }) });
  await expect(sleepyCard.getByText("19", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "缺少互动数据" }).getByText(missingName)).toBeVisible();
  await expect(page.getByText(optedOut)).toHaveCount(0);
  await sleepyCard.getByRole("button", { name: "生成唤醒建议" }).click();
  await page.getByRole("button", { name: "同意并分析" }).click();
  await expect(sleepyCard.getByText("唤醒建议已保存。")).toBeVisible();
  await sleepyCard.getByRole("button", { name: "创建跟进任务" }).click();
  await expect(sleepyCard.getByText("任务已列入 AI 待确认。")).toBeVisible();
  await sleepyCard.getByText("推荐话术").click();
  await capture(page, project, "customer-dormant");

  await page.getByRole("link", { name: "数据导入", exact: true }).click();
  if (isDesktop) {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([
      ["字段甲", "公司", "外部客户 ID"], [fileContact, "浅屿包装厂", sourceId], [extra, "一瓦烘焙实验室", "fictional-second-desktop"],
    ]), "客户");
    await upload(page, "桌面客户资料.xlsx", write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer);
  } else {
    await upload(page, "移动客户资料.csv", `字段甲,公司,外部客户 ID\n${fileContact},浅屿包装厂,${sourceId}\n${extra},一瓦烘焙实验室,fictional-second-mobile`);
  }
  await page.getByRole("button", { name: "解析文件" }).click();
  await page.getByRole("combobox", { name: /客户名称/ }).selectOption("0");
  await page.getByRole("button", { name: "检查并预览" }).click();
  await expect(page.getByRole("button", { name: "确认导入", exact: true })).toBeEnabled();
  await capture(page, project, "customer-imports");
  await confirmImport(page);

  await page.getByRole("button", { name: "新建导入" }).click();
  await page.getByRole("radio", { name: "聊天记录" }).check();
  const messageDate = addBusinessDays(shanghaiDate(), -1);
  const chat = `客户标识,客户名称,发送方,消息正文,消息时间,外部消息 ID\n${sourceId},${fileContact},客户,样品需独立装,${messageDate} 09:30,${sourceId}-1\nunknown-${project},${who},销售,已补寄一份规格表,${messageDate} 13:30,${sourceId}-2`;
  await upload(page, "聊天导出.csv", chat);
  await page.getByRole("button", { name: "解析文件" }).click();
  await page.getByRole("button", { name: "检查并预览" }).click();
  await expect(page.getByRole("button", { name: "确认导入", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "匹配客户" }).click();
  form = page.getByRole("dialog");
  await form.getByLabel("选择客户").selectOption(customerId);
  await form.getByRole("button", { name: "应用匹配" }).click();
  await page.getByRole("button", { name: "更新预览" }).click();
  await confirmImport(page);

  await page.getByRole("button", { name: "新建导入" }).click();
  await upload(page, "仅文本.html", `<!doctype html><main><p>${unsupported}可见文本</p><script>throw Error('unexpected')</script></main>`);
  await page.getByRole("button", { name: "解析文件" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "无法识别可导入的 HTML 表格" })).toBeVisible();
  await page.getByText("可见文本", { exact: true }).click();
  await expect(page.getByText(unsupported + "可见文本")).toBeVisible();

  await page.getByRole("button", { name: "新建导入" }).click();
  await page.getByRole("radio", { name: "聊天记录" }).check();
  const yunkeName = isDesktop ? "云客虚构联系人甲" : "云客虚构联系人乙";
  const yunkeSeed = { type: 1, messageType: "1", isDel: "0", roomid: "", wechatId: "synthetic-employee",
    oriTalker: "synthetic-peer-" + project, mine: false, timestamp: Date.parse(messageDate + "T09:30:00+08:00") };
  const yunkeRows = [{ ...yunkeSeed, msgSvrId: "6001", text: "虚构云客聊天：想了解新样品。" },
    { ...yunkeSeed, mine: true, msgSvrId: "6002", text: "虚构云客聊天：已提供资料。" }];
  const html = "<html><script>function loadData(){const arr = \n" + JSON.stringify(yunkeRows)
    + "\nconst wxInfo = \n" + JSON.stringify({
      wechatId: "synthetic-employee", friendId: "synthetic-peer-" + project, friendName: yunkeName,
    }) + "\n}</script></html>";
  await upload(page, "云客样本.html", html);
  await page.getByRole("button", { name: "解析文件" }).click();
  await expect(page.getByText("确认导入后将新建 1 位客户，并导入相应聊天记录。")).toBeVisible();
  await expect(page.getByRole("button", { name: "匹配已有客户" })).toHaveCount(1);
  const confirmYunke = page.getByRole("button", { name: "确认导入", exact: true });
  await expect(confirmYunke).toBeEnabled();
  await confirmYunke.click();
  await expect(page.getByRole("status").filter({ hasText: "导入完成" })).toBeVisible();

  await page.getByRole("link", { name: "客户管理", exact: true }).click();
  await expect(page.getByRole("link", { name: new RegExp(fileContact) })).toBeVisible();
  await capture(page, project, "customer-list");
  await page.getByRole("link", { name: new RegExp(yunkeName) }).click();
  await expect(page.getByText("虚构云客聊天：想了解新样品。", { exact: true })).toBeVisible();
  await expect(page.getByText("虚构云客聊天：已提供资料。", { exact: true })).toBeVisible();
  await page.goto(customerPath);
  await expect(page.getByText("已补寄一份规格表", { exact: true })).toBeVisible();
  expect(invalidErrors).toEqual([]);
});
