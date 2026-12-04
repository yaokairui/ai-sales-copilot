import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { crc32 } from "node:zlib";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { utils, write } from "xlsx";

import { GET as listCustomerRoute, POST as createCustomerRoute } from "../src/app/api/customers/route";
import { GET as detailRoute, PATCH as editCustomerRoute } from "../src/app/api/customers/[id]/route";
import { GET as timelineRoute, POST as messageRoute } from "../src/app/api/customers/[id]/messages/route";
import { POST as analyzeRoute } from "../src/app/api/customers/[id]/analyze/route";
import { GET as dormantRoute } from "../src/app/api/customers/dormant/route";
import { GET as summaryRoute } from "../src/app/api/dashboard/customer-summary/route";
import { GET as listTaskRoute, POST as createTaskRoute } from "../src/app/api/follow-up-tasks/route";
import { PATCH as editTaskRoute } from "../src/app/api/follow-up-tasks/[id]/route";
import { POST as previewRoute } from "../src/app/api/imports/preview/route";
import { GET as readImportRoute } from "../src/app/api/imports/[id]/route";
import { POST as commitImportRoute } from "../src/app/api/imports/[id]/commit/route";
import { GET as readOldGeneration } from "../src/app/api/generations/[id]/route";
import { GET as readHealth } from "../src/app/api/health/ai/route";
import type { CustomerAnalysisInput } from "../src/lib/ai/prompts/customer-analysis";
import type { CustomerAnalysisDraft } from "../src/lib/ai/schemas/customer-analysis";
import type { AiConfig, Generation } from "../src/lib/contracts";
import type { ImportKind, ImportOptions } from "../src/lib/customer/contracts";
import { getDatabase, openDatabase } from "../src/lib/db";
import type { analyzeCustomer } from "../src/lib/server/customer/analysis";
import type { Customer, customerDetail, customerSummary, dormantCustomers, timeline } from "../src/lib/server/customer/customers";
import type { readImport } from "../src/lib/server/customer/imports";
import type { listTasks, updateTask } from "../src/lib/server/customer/tasks";

const origin = "http://127.0.0.1:3211";
const databaseName = "studio.sqlite";
type ImportView = ReturnType<typeof readImport>;
type AnalysisView = Awaited<ReturnType<typeof analyzeCustomer>>;
type Task = ReturnType<typeof updateTask>;
type Detail = ReturnType<typeof customerDetail>;
type Timeline = ReturnType<typeof timeline>;

function isolate(t: TestContext, mock = true) {
  const directory = mkdtempSync(join(tmpdir(), "sales-copilot-customers-"));
  const envNames = [
    "DATA_DIR", "AI_PROVIDER", "AI_MOCK_ENABLED", "AI_PRICES_USD_PER_MILLION",
    "DEEPSEEK_API_KEY", "DEEPSEEK_BASE_URL", "DEEPSEEK_MODEL", "DEEPSEEK_VISION_MODEL", "OPENAI_API_KEY",
    "APP_MODE",
  ] as const;
  const original = envNames.map((key) => [key, process.env[key]] as const);
  for (const name of envNames) delete process.env[name];
  process.env.DATA_DIR = directory;
  process.env.AI_PROVIDER = "deepseek";
  if (mock) process.env.AI_MOCK_ENABLED = "1";
  t.after(() => {
    try {
      if (existsSync(join(directory, databaseName))) getDatabase().$client.close();
      rmSync(directory, { recursive: true });
    } finally {
      for (const [key, value] of original) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  return directory;
}

function request(path: string, method = "GET", body?: unknown, headers?: HeadersInit) {
  const requestHeaders = new Headers(headers);
  if (body !== undefined && !(body instanceof FormData)) requestHeaders.set("Content-Type", "application/json");
  return new Request(origin + path, {
    method,
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    headers: requestHeaders,
  });
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });

async function data<T>(response: Response, status = 200): Promise<T> {
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  assert.ok("data" in result);
  return result.data as T;
}

async function error(response: Response, status: number, code?: string) {
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  if (code) assert.equal(result.error?.code, code);
  assert.ok(result.error?.message);
  return result.error as { code: string; message: string };
}

function shanghaiDate(offsetDays = 0) {
  const local = new Date(Date.now() + (8 * 60 * 60 + offsetDays * 24 * 60 * 60) * 1_000);
  return local.toISOString().slice(0, 10);
}

function atDay(offsetDays: number, time = "09:30:00") {
  return new Date(`${shanghaiDate(offsetDays)}T${time}+08:00`).toISOString();
}

async function create(fields: { name: string; company?: string; phone?: string; notes?: string }) {
  return data<Customer>(await createCustomerRoute(request("/api/customers", "POST", fields)), 201);
}

async function detail(id: string) {
  return data<Detail>(await detailRoute(request("/api/customers/" + id), context(id)));
}

async function communicate(
  id: string,
  kind: "customer" | "sales" | "phone" | "visit" | "other",
  body: string,
  occurredAt: string,
  options: { meaningful?: boolean; requestId?: string } = {},
) {
  return data<Timeline["items"][number]>(await messageRoute(request(`/api/customers/${id}/messages`, "POST",
    { kind, body, occurredAt, ...options }), context(id)), 201);
}

async function readTimeline(id: string, before?: string) {
  const cursor = before ? "?before=" + encodeURIComponent(before) : "";
  return data<Timeline>(await timelineRoute(request(`/api/customers/${id}/messages` + cursor), context(id)));
}

function analysisRequest(id: string, purpose: "follow_up" | "wake_up" = "follow_up", consent = true) {
  return analyzeRoute(request(`/api/customers/${id}/analyze`, "POST", { purpose, consent }), context(id));
}

async function analyze(id: string, purpose: "follow_up" | "wake_up" = "follow_up") {
  return data<AnalysisView>(await analysisRequest(id, purpose));
}

async function changeTask(task: Task, action: string, changes: { dueDate?: string; suggestedMessage?: string } = {}) {
  return data<Task>(await editTaskRoute(request(`/api/follow-up-tasks/${task.id}`, "PATCH",
    { action, expectedUpdatedAt: task.updatedAt, ...changes }), context(task.id)));
}

async function tasks(query: string) {
  return data<ReturnType<typeof listTasks>>(await listTaskRoute(request("/api/follow-up-tasks?" + query)));
}

function upload(kind: ImportKind, filename: string, content: string | Uint8Array, source = "fixture") {
  const form = new FormData();
  form.set("kind", kind);
  form.set("source", source);
  form.set("file", new File([typeof content === "string" ? content : Uint8Array.from(content)], filename));
  return previewRoute(request("/api/imports/preview", "POST", form));
}

async function preview(id: string, options: ImportOptions) {
  return data<ImportView>(await previewRoute(request("/api/imports/preview", "POST", { id, ...options })));
}

function commit(view: ImportView, confirm = true) {
  const id = view.batch.id;
  assert.ok(view.previewToken);
  return commitImportRoute(request(`/api/imports/${id}/commit`, "POST", {
    ...view.options, previewToken: view.previewToken, confirm,
  }), context(id));
}

test("incremental migration preserves V0.1 rows, foreign keys, and history after reopening", async (t) => {
  const directory = isolate(t);
  const legacy = join(directory, "legacy-migrations");
  mkdirSync(join(legacy, "meta"), { recursive: true });
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
    entries: { idx: number; tag: string }[];
  };
  const entries = journal.entries.filter(({ idx }) => idx < 3);
  writeFileSync(join(legacy, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const { tag } of entries) writeFileSync(join(legacy, tag + ".sql"), readFileSync(join("drizzle", tag + ".sql")));

  const filename = join(directory, databaseName);
  const database = new Database(filename);
  const id = randomUUID();
  const asset = randomUUID();
  const variant = randomUUID();
  const createdAt = "2026-08-01T01:00:00.000Z";
  try {
    database.pragma("foreign_keys = ON");
    migrate(drizzle(database), { migrationsFolder: legacy });
    database.prepare("INSERT INTO assets VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      asset, "旧素材.webp", asset + ".webp", "fixture-old-asset-hash", "image/webp", 200, 32, 32, createdAt);
    database.prepare("INSERT INTO generations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      id, "wechat", "natural", "迁移前内容", "虚构测试读者", "", "mock", "mock", "completed", createdAt, createdAt);
    database.prepare("INSERT INTO generation_assets VALUES (?, ?, ?)").run(id, asset, 0);
    database.prepare("INSERT INTO generation_variants VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      variant, id, "natural", "迁移前标题", "迁移前正文", "[]", "", "", "", "mock", "mock", createdAt);
    assert.equal(database.prepare<[], { n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name='customers'").get()?.n, 0);
  } finally {
    database.close();
  }

  for (let pass = 0; pass < 2; pass++) {
    const migrated = openDatabase(filename);
    try {
      assert.deepEqual(migrated.client.pragma("foreign_key_check"), []);
      assert.equal(migrated.client.prepare<[], { n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE name='customers'").get()?.n, 1);
      assert.equal(migrated.client.prepare<[], { n: number }>("SELECT count(*) AS n FROM __drizzle_migrations").get()?.n, journal.entries.length);
    } finally {
      migrated.client.close();
    }
  }
  const generation = await data<Generation>(await readOldGeneration(request("/api/generations/" + id), context(id)));
  assert.equal(generation.description, "迁移前内容");
  assert.deepEqual(generation.assetIds, [asset]);
  assert.equal(generation.variants[0].id, variant);
  assert.equal(generation.variants[0].body, "迁移前正文");
});

test("customer CRUD protects the local API and rejects stale or duplicate edits", async (t) => {
  isolate(t);
  const customer = await create({ name: "测试客户", company: "虚构乙号", phone: "15500000001" });
  const path = "/api/customers/" + customer.id;
  await error(await listCustomerRoute(new Request("http://public.example/api/customers")), 403);
  await error(await editCustomerRoute(request(path, "PATCH", {
    name: "跨域请求", expectedUpdatedAt: customer.updatedAt,
  }, { Origin: "http://foreign.example" }), context(customer.id)), 403);
  await error(await createCustomerRoute(request("/api/customers", "POST", {
    name: "不同姓名", phone: "+86 155 0000 0001",
  })), 409, "DUPLICATE_PHONE");
  await error(await createCustomerRoute(request("/api/customers", "POST", {
    name: customer.name, company: customer.company,
  })), 409, "SIMILAR_CUSTOMER");

  const edited = await data<Customer>(await editCustomerRoute(request(path, "PATCH", {
    name: "已编辑测试客户", expectedUpdatedAt: customer.updatedAt,
  }), context(customer.id)));
  assert.equal(edited.name, "已编辑测试客户");
  assert.equal(edited.company, customer.company);
  assert.equal(edited.phone, customer.phone);
  await error(await editCustomerRoute(request(path, "PATCH", {
    company: "旧标签页覆盖", expectedUpdatedAt: customer.updatedAt,
  }), context(customer.id)), 409, "CUSTOMER_CHANGED");
  const search = "/api/customers?search=" + encodeURIComponent("已编辑") + "&intent=unknown&status=active";
  assert.deepEqual((await data<Customer[]>(await listCustomerRoute(request(search)))).map(({ id }) => id), [customer.id]);
  const archived = await data<Customer>(await editCustomerRoute(request(path, "PATCH", {
    status: "archived", expectedUpdatedAt: edited.updatedAt,
  }), context(customer.id)));
  assert.equal(archived.status, "archived");
  assert.equal((await detail(customer.id)).customer.id, customer.id);
});

test("preview, remap and transactionally import XLSX, XLS and CSV without merging similar names", async (t) => {
  isolate(t);
  for (const bookType of ["xlsx", "xls"] as const) {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([
      ["联系人", "单位", "客户编号", "手机号"],
      [`演示-${bookType}`, "虚构单位", `SYN-${bookType}`, bookType === "xls" ? "15500000002" : "15500000003"],
    ]), "客户");
    const bytes = write(workbook, { type: "buffer", bookType }) as Buffer;
    const initial = await data<ImportView>(await upload("customers", `contacts.${bookType}`, bytes));
    assert.equal(initial.batch.status, "preview", initial.batch.error ?? undefined);
    assert.equal(initial.canCommit, false);
    assert.equal(initial.rows[0].state, "failed");
    const mapped = await preview(initial.batch.id, { choices: {}, mapping: { name: 0, company: 1, externalId: 2, phone: 3 } });
    assert.equal(mapped.canCommit, true);
    assert.equal(mapped.counts.ready, 1);
    await error(await commit(mapped, false), 400);
    const stillPrivate = await data<Customer[]>(await listCustomerRoute(request("/api/customers?search=" + encodeURIComponent(`演示-${bookType}`))));
    assert.ok(stillPrivate.every(({ name }) => name !== `演示-${bookType}`));
    const committed = await data<ImportView>(await commit(mapped));
    assert.equal(committed.batch.successCount, 1);
    const row = committed.rows[0];
    assert.ok(row.customerId);
    const record = await detail(row.customerId);
    assert.equal(record.externalIds[0].externalId, `SYN-${bookType}`);
  }

  const initial = await data<ImportView>(await upload("customers", "contacts.csv", [
    "客户名称,公司,外部客户ID,手机号,邮箱",
    "不同姓名,虚构单位,SYN-xlsx,15500000003,",
    "演示-xlsx,虚构单位,,,",
    "第三家公司,独立虚构公司,SYN-csv,15500000004,valid@example.test",
    "错误资料,虚构,broken-id,not-phone,",
  ].join("\n")));
  assert.deepEqual(initial.rows.map(({ state }) => state), ["duplicate", "similar", "ready", "failed"]);
  assert.equal(initial.canCommit, false);
  await error(await commit(initial), 409, "IMPORT_UNRESOLVED");
  const resolved = await preview(initial.batch.id, { ...initial.options, choices: { [initial.rows[1].rowNumber]: { action: "keep" } } });
  const [first, retry] = await Promise.all([commit(resolved), commit(resolved)]);
  const committed = await data<ImportView>(first);
  const replayed = await data<ImportView>(retry);
  assert.deepEqual([committed.batch.successCount, committed.batch.skippedCount, committed.batch.failedCount], [2, 1, 1]);
  assert.deepEqual(committed, replayed);
  assert.notEqual(committed.rows[1].customerId, committed.rows[2].customerId);
  const fetched = await data<ImportView>(await readImportRoute(request("/api/imports/" + initial.batch.id), context(initial.batch.id)));
  assert.equal(fetched.rows[3].status, "failed");
  assert.doesNotMatch(JSON.stringify(fetched.batch), /"original":/);
});

test("chat import resolves rows, checks preview freshness and deduplicates repeated CSV messages", async (t) => {
  isolate(t);
  const existing = await create({ name: "已有虚构联系人" });
  const content = [
    "客户标识,客户名称,发送方,消息正文,消息时间,消息ID",
    "SYN-existing,已有虚构联系人,客户,第一条互动,2026-12-03 09:00,m-1",
    "SYN-new,待创建虚构联系人,客户,第一次沟通,2026-12-03 09:05,m-2",
    "SYN-new,待创建虚构联系人,销售,已答复,2026-12-03 09:10,m-3",
    "SYN-skip,可忽略虚构联系人,销售,不在范围内,2026-12-03 10:00,m-4",
  ].join("\n");

  const initial = await data<ImportView>(await upload("messages", "chat.csv", content));
  assert.equal(initial.counts.unresolved, 4);
  assert.equal((await readTimeline(existing.id)).items.length, 0);
  const choices: ImportOptions["choices"] = {
    [initial.rows[0].rowNumber]: { action: "link", customerId: existing.id },
    [initial.rows[1].rowNumber]: { action: "create", name: "新虚构联系人" },
    [initial.rows[3].rowNumber]: { action: "skip" },
  };
  const mapped = await preview(initial.batch.id, { ...initial.options, choices });
  assert.equal(mapped.counts.ready, 3);
  await error(await commit({ ...mapped, previewToken: "0".repeat(64) }), 409, "IMPORT_PREVIEW_CHANGED");
  const committed = await data<ImportView>(await commit(mapped));
  assert.deepEqual([committed.batch.successCount, committed.batch.skippedCount, committed.batch.failedCount], [3, 1, 0]);
  const newId = committed.rows[1].customerId;
  assert.ok(newId);
  assert.equal(committed.rows[2].customerId, newId);
  const newTimeline = (await readTimeline(newId)).items;
  assert.deepEqual(newTimeline.map(({ kind }) => kind), ["sales", "customer"]);
  assert.equal(newTimeline[1].occurredAt, "2026-12-03T01:05:00.000Z");

  const repeat = await data<ImportView>(await upload("messages", "same-contents.csv", content));
  assert.deepEqual(repeat.rows.map(({ state }) => state), ["duplicate", "duplicate", "duplicate", "unmatched"]);
  const reviewRepeat = await preview(repeat.batch.id, { ...repeat.options, choices: { [repeat.rows[3].rowNumber]: { action: "skip" } } });
  const finished = await data<ImportView>(await commit(reviewRepeat));
  assert.deepEqual([finished.batch.successCount, finished.batch.skippedCount], [0, 4]);
  assert.equal((await readTimeline(newId)).items.length, 2);
});

test("generic HTML import accepts visible table records and retains failures without importing unsafe or unrecognized files", async (t) => {
  const directory = isolate(t);
  const valid = await data<ImportView>(await upload("customers", "table.html",
    "<main><table><tr><th>客户名称</th><th>公司</th></tr><tr><td>云杉&amp;合伙人<script>hidden()</script></td><td>虚构示例</td></tr></table></main>"));
  assert.equal(valid.rows[0].cells[0], "云杉&合伙人");
  const committed = await data<ImportView>(await commit(valid));
  assert.equal(committed.batch.successCount, 1);

  const invalid = "<html><body><main>只显示文本</main><script>private-script-content</script><style>.x { color: red }</style><img src='https://example.test/never'></body></html>";
  const unknown = await data<ImportView>(await upload("customers", "unknown.html", invalid));
  assert.equal(unknown.batch.status, "failed");
  assert.equal(unknown.batch.visibleText, "只显示文本");
  assert.ok(unknown.batch.error);
  assert.equal(unknown.canCommit, false);
  assert.deepEqual(unknown.rows, []);
  const wrongType = await data<ImportView>(await upload("customers", "not-a-workbook.xlsx", invalid));
  assert.equal(wrongType.batch.status, "failed");
  const disk = new Database(join(directory, databaseName), { readonly: true });
  try {
    const stored = disk.prepare("SELECT original FROM import_batches WHERE id=?").get(unknown.batch.id) as { original: Buffer };
    assert.equal(stored.original.toString(), invalid);
  } finally {
    disk.close();
  }
});

test("timeline orders both sends and activities, and dormancy uses Shanghai calendar days and genuine interactions", async (t) => {
  isolate(t);
  const reached = await create({ name: "十五天边界" });
  const fresh = await create({ name: "十四天边界" });
  const blocked = await create({ name: "明确拒绝联系" });
  const missing = await create({ name: "没有有效互动" });
  const reopened = await create({ name: "近期有效拜访" });

  const replyId = randomUUID();
  const reply = await communicate(reached.id, "customer", "收到，等采购预算。", atDay(-15, "23:30:00"), { requestId: replyId });
  const repeated = await communicate(reached.id, "customer", "收到，等采购预算。", atDay(-15, "23:30:00"), { requestId: replyId });
  assert.equal(reply.id, repeated.id);
  await communicate(reached.id, "sales", "单方面促销通知", atDay(-1));
  await communicate(reached.id, "phone", "无人接听", atDay(-2), { meaningful: false });
  await communicate(fresh.id, "customer", "收到样品。", atDay(-14));
  await communicate(blocked.id, "customer", "请不要再联系我。", atDay(-25));
  await communicate(missing.id, "sales", "单方面发送资料", atDay(-30));
  await communicate(reopened.id, "customer", "收到。", atDay(-25));
  await communicate(reopened.id, "visit", "客户当面确认样品已收到。", atDay(-1));

  const timeline = await readTimeline(reached.id);
  assert.deepEqual(timeline.items.map(({ kind }) => kind), ["sales", "phone", "customer"]);
  const reachedDetail = await detail(reached.id);
  assert.equal(reachedDetail.customer.lastCustomerMessageAt, atDay(-15, "23:30:00"));
  assert.equal(reachedDetail.customer.lastMeaningfulInteractionAt, atDay(-15, "23:30:00"));
  assert.equal(reachedDetail.customer.lastMessageAt, atDay(-1));
  assert.equal((await detail(blocked.id)).customer.status, "do_not_contact");

  const dormant = await data<ReturnType<typeof dormantCustomers>>(await dormantRoute(request("/api/customers/dormant")));
  assert.equal(dormant.threshold, 15);
  assert.deepEqual(dormant.items.map((item) => [item.customer.id, item.days]), [[reached.id, 15]]);
  assert.deepEqual(dormant.missing.map(({ id }) => id), [missing.id]);
  const with14 = await data<ReturnType<typeof dormantCustomers>>(await dormantRoute(request("/api/customers/dormant?days=14")));
  assert.deepEqual(new Set(with14.items.map((item) => item.customer.id)), new Set([reached.id, fresh.id]));
  assert.equal((await analyze(blocked.id, "wake_up")).task, null);
  const summary = await data<ReturnType<typeof customerSummary>>(await summaryRoute(request("/api/dashboard/customer-summary")));
  assert.deepEqual([summary.customers, summary.dormant, summary.missingInteraction], [5, 1, 1]);
});

test("configured Responses integration verifies evidence, dates, usage, retry, and manual task lifecycle", async (t) => {
  const directory = isolate(t, false);
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T04:00:00Z") });
  const payloads: Array<{ model: string; input: string; store: boolean; text: { format: { strict: boolean } } }> = [];
  let mode: "valid" | "malformed" | "authFailure" = "valid";
  const server = createServer(async (incoming, outgoing) => {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    const payload = JSON.parse(Buffer.concat(chunks).toString()) as typeof payloads[number];
    payloads.push(payload);
    if (mode === "authFailure") {
      outgoing.writeHead(401, { "Content-Type": "application/json" });
      outgoing.end(JSON.stringify({ error: { message: "fixture-key-must-not-leak" } }));
      return;
    }
    const input = JSON.parse(payload.input) as CustomerAnalysisInput;
    const customer = input.recent.find((entry) => entry.kind === "customer");
    const seller = input.recent.find((entry) => entry.kind === "sales");
    const output: CustomerAnalysisDraft = {
      customerNeeds: ["采购样品"],
      purchaseIntentLevel: "high",
      purchaseIntentScore: 85,
      purchaseStage: "planning",
      customerValueLevel: "high",
      valueAssessmentType: "actual",
      valueEvidence: ["假设有真实订单金额"],
      mainConcerns: [],
      recommendedCalendarDate: "2027-07-05",
      dateEvidenceId: customer?.id ?? null,
      dateExpression: customer?.dateHints[0]?.expression ?? null,
      followUpReason: "核对采购计划",
      recommendedAction: "跟进样品",
      suggestedMessage: "方便时请告诉我样品需要的数量。",
      confidenceScore: 92,
      evidenceMessageIds: [randomUUID(), ...(seller ? [seller.id] : [])],
      dataLimitations: [],
    };
    outgoing.writeHead(200, { "Content-Type": "application/json" });
    outgoing.end(JSON.stringify({
      object: "response",
      status: "completed",
      model: payload.model,
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(mode === "malformed" ? { broken: true } : output) }] }],
      usage: { input_tokens: 400, output_tokens: 120, input_tokens_details: { cached_tokens: 50 } },
    }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise<void>((resolve, reject) => server.close((failure) => failure ? reject(failure) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  process.env.DEEPSEEK_API_KEY = "fixture-key-must-not-leak";
  process.env.DEEPSEEK_MODEL = "fixture-customer-text";
  process.env.DEEPSEEK_BASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.AI_PRICES_USD_PER_MILLION = '{"deepseek:fixture-customer-text":{"input":0.3,"cachedInput":0.01,"output":1.2}}';

  const customer = await create({ name: "结构化测试客户", phone: "15500000009", notes: "邮箱 owner@example.test" });
  const evidence = await communicate(customer.id, "customer", "下周采购 30 件样品。明天对规格，后天要报价，三天后确认。下个月收货，月底盘点，2026-12-11 再联系。", "2026-12-02T16:01:00.000Z");
  await communicate(customer.id, "sales", "促销广播，请打 15500000009。", "2026-12-03T00:01:00.000Z");
  await error(await analysisRequest(customer.id, "follow_up", false), 400);
  assert.equal(payloads.length, 0);

  const [first, duplicate] = await Promise.all([analyze(customer.id), analyze(customer.id)]);
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].model, "fixture-customer-text");
  assert.equal(payloads[0].text.format.strict, true);
  assert.equal(payloads[0].store, false);
  assert.doesNotMatch(payloads[0].input, /15500000009|owner@example\.test/);
  assert.deepEqual(JSON.parse(payloads[0].input).recent[1].dateHints.map(({ expression, date }: { expression: string; date: string }) => [expression, date]), [
    ["下周", "2026-12-07"], ["明天", "2026-12-04"], ["后天", "2026-12-05"], ["三天后", "2026-12-06"],
    ["下个月", "2027-01-01"], ["月底", "2026-12-31"], ["2026-12-11", "2026-12-11"],
  ]);
  assert.equal(first.insight.id, duplicate.insight.id);
  assert.equal(first.insight.provider, "deepseek");
  assert.equal(first.insight.analysis.recommendedFollowUpAt, "2026-12-07T01:00:00.000Z");
  assert.equal(first.insight.analysis.followUpDateBasis?.requiresConfirmation, true);
  assert.equal(first.insight.analysis.followUpDateBasis?.evidenceId, evidence.id);
  assert.deepEqual(first.insight.analysis.evidenceMessageIds, [evidence.id]);
  assert.equal(first.insight.analysis.valueAssessmentType, "insufficient_data");
  assert.deepEqual(first.insight.analysis.valueEvidence, []);
  assert.deepEqual((await detail(customer.id)).evidence.map(({ id }) => id), [evidence.id]);
  assert.ok(first.task);
  assert.equal(first.task.status, "proposed");
  assert.equal(duplicate.task?.id, first.task.id);
  assert.deepEqual((await tasks("bucket=proposed")).map(({ task }) => task.id), [first.task.id]);

  await error(await editTaskRoute(request(`/api/follow-up-tasks/${first.task.id}`, "PATCH", {
    action: "complete", expectedUpdatedAt: first.task.updatedAt,
  }), context(first.task.id)), 409, "INVALID_TASK_STATE");
  const confirmed = await changeTask(first.task, "confirm", { dueDate: shanghaiDate(-1) });
  assert.equal(confirmed.status, "pending");
  assert.equal((await tasks("bucket=overdue")).length, 1);
  const edited = await changeTask(confirmed, "edit", { dueDate: shanghaiDate(), suggestedMessage: "编辑后的跟进草稿。" });
  assert.equal((await tasks("bucket=today")).length, 1);
  assert.equal(edited.suggestedMessage, "编辑后的跟进草稿。");
  const postponed = await changeTask(edited, "postpone", { dueDate: shanghaiDate(3) });
  assert.equal(postponed.dueDate, shanghaiDate(3));
  assert.equal((await tasks("bucket=upcoming")).length, 1);
  const completed = await changeTask(postponed, "complete");
  assert.equal(completed.status, "completed");
  assert.ok(completed.completedAt);
  assert.equal((await tasks("bucket=completed")).length, 1);
  assert.equal((await analyze(customer.id)).task?.id, completed.id);

  const explicit = await createTaskRoute(request("/api/follow-up-tasks", "POST", {
    customerId: customer.id, insightId: first.insight.id,
  }));
  assert.ok(explicit.ok, await explicit.clone().text());
  assert.equal((await explicit.json()).data.id, completed.id);
  const wake = await analyze(customer.id, "wake_up");
  assert.equal(wake.task, null);
  const wakeTask = await data<Task>(await createTaskRoute(request("/api/follow-up-tasks", "POST", {
    customerId: customer.id, insightId: wake.insight.id,
  })), 201);
  const ignored = await changeTask(wakeTask, "ignore");
  assert.equal(ignored.status, "ignored");
  assert.equal((await tasks("bucket=ignored")).length, 1);

  const other = await create({ name: "无有效证据" });
  await communicate(other.id, "sales", "样品和采购资料群发。", atDay(-1));
  const limited = await analyze(other.id);
  assert.deepEqual(limited.insight.analysis.evidenceMessageIds, []);
  assert.equal(limited.insight.analysis.purchaseIntentLevel, "unknown");
  assert.equal(limited.task, null);

  const invalid = await create({ name: "验证失败的虚构客户" });
  mode = "malformed";
  await error(await analysisRequest(invalid.id), 502, "AI_INVALID_OUTPUT");
  mode = "authFailure";
  const rejected = await error(await analysisRequest(invalid.id), 502, "AI_AUTH_FAILED");
  assert.doesNotMatch(rejected.message, /fixture-key-must-not-leak/);
  assert.equal((await detail(invalid.id)).insight, null);
  assert.equal((await tasks("customerId=" + invalid.id)).length, 0);

  const db = new Database(join(directory, databaseName), { readonly: true });
  try {
    const usage = db.prepare("SELECT status, input_tokens AS input, output_tokens AS output FROM ai_usage WHERE task='customer_analysis' ORDER BY rowid").all();
    assert.deepEqual(usage, [
      { status: "success", input: 400, output: 120 },
      { status: "success", input: 400, output: 120 },
      { status: "success", input: 400, output: 120 },
      { status: "invalid", input: 400, output: 120 },
      { status: "invalid", input: 400, output: 120 },
      { status: "error", input: null, output: null },
    ]);
  } finally {
    db.close();
  }
});

test("cursor pagination covers communication history with matching timestamps across types", async (t) => {
  isolate(t);
  const customer = await create({ name: "时间线同秒测试" });
  const occurredAt = atDay(-5);
  const writes = await Promise.all(Array.from({ length: 44 }, (_, index) =>
    communicate(customer.id, index % 2 ? "customer" : "visit", `测试沟通 ${index}`, occurredAt)));
  const first = await readTimeline(customer.id);
  assert.equal(first.items.length, 40);
  assert.ok(first.next);
  const next = await readTimeline(customer.id, first.next);
  assert.equal(next.items.length, 4);
  assert.equal(next.next, null);
  const ids = [...first.items, ...next.items].map(({ id }) => id);
  assert.equal(new Set(ids).size, 44);
  assert.deepEqual(new Set(ids), new Set(writes.map(({ id }) => id)));
});

test("public demo seeds fictional customers in an isolated read-only workspace and forces Mock AI", async (t) => {
  const directory = isolate(t);
  const localOnly = await create({ name: "此记录只应出现在本地真实模式" });
  process.env.APP_MODE = "demo";
  process.env.DEEPSEEK_API_KEY = "demo-must-never-use-a-real-key";
  process.env.DEEPSEEK_MODEL = "fixture-live-model";
  try {
    const demoCustomers = await data<Customer[]>(await listCustomerRoute(new Request("http://demo.example.test/api/customers")));
    assert.ok(demoCustomers.length > 0);
    assert.ok(demoCustomers.every(({ source, phone, email }) => source === "demo" && !phone && !email));
    assert.ok(demoCustomers.every(({ id }) => id !== localOnly.id));
    assert.ok(existsSync(join(directory, "public-demo", databaseName)));
    await error(await createCustomerRoute(request("/api/customers", "POST", { name: "公开环境写入" })), 403, "DEMO_READ_ONLY");
    await error(await analysisRequest(demoCustomers[0].id), 403, "DEMO_READ_ONLY");
    const health = await data<AiConfig>(await readHealth());
    assert.equal(health.mode, "mock");
    assert.equal(health.keyConfigured, false);
    assert.doesNotMatch(JSON.stringify(health), /demo-must-never-use-a-real-key/);
  } finally {
    if (existsSync(join(directory, "public-demo", databaseName))) getDatabase().$client.close();
    delete process.env.APP_MODE;
  }
  const local = await data<Customer[]>(await listCustomerRoute(request("/api/customers")));
  assert.deepEqual(local.map(({ id }) => id), [localOnly.id]);
});

test("repeating an identical chat file with no identifiers recognizes previously imported messages", async (t) => {
  isolate(t);
  const transcript = [
    "客户名称,发送方,消息正文,消息时间",
    "无导出标识的虚构客户,客户,买方测试回复,2026-12-03 10:00",
    "无导出标识的虚构客户,销售,卖方测试回复,2026-12-03 10:05",
  ].join("\n");
  const fresh = await data<ImportView>(await upload("messages", "unkeyed.csv", transcript));
  assert.equal(fresh.counts.unresolved, 2);
  const resolved = await preview(fresh.batch.id, {
    ...fresh.options,
    choices: {
      [fresh.rows[0].rowNumber]: { action: "create", name: "第一位虚构客户" },
      [fresh.rows[1].rowNumber]: { action: "create", name: "第二位虚构客户" },
    },
  });
  assert.equal((await data<ImportView>(await commit(resolved))).batch.successCount, 2);
  const repeated = await data<ImportView>(await upload("messages", "renamed-unkeyed.csv", transcript));
  assert.deepEqual(repeated.rows.map(({ state }) => state), ["duplicate", "duplicate"]);
  const committed = await data<ImportView>(await commit(repeated));
  assert.deepEqual([committed.batch.successCount, committed.batch.skippedCount], [0, 2]);
  const contacts = await data<Customer[]>(await listCustomerRoute(request("/api/customers")));
  assert.equal(contacts.length, 2);
});

test("Excel chat timestamp cells preserve both calendar date and time", async (t) => {
  isolate(t);
  const customer = await create({ name: "办公表格虚构联系人", phone: "15500000008" });
  const serial = Date.parse("2026-12-03T09:30:00Z") / 86_400_000 + 25_569;
  const workbook = utils.book_new();
  const sheet = utils.aoa_to_sheet([
    ["客户标识", "发送方", "消息正文", "消息时间"],
    [customer.phone, "客户", "Excel 日期夹带时间", serial],
  ]);
  sheet.D2.z = "m/d/yy hh:mm";
  utils.book_append_sheet(workbook, sheet, "聊天");
  const excel = write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;

  const initial = await data<ImportView>(await upload("messages", "date-time.xlsx", excel));
  assert.equal(initial.rows[0].state, "ready", initial.rows[0].note);
  assert.equal((await data<ImportView>(await commit(initial))).batch.successCount, 1);
  const message = (await readTimeline(customer.id)).items[0];
  assert.equal(message.occurredAt, "2026-12-03T01:30:00.000Z");
});

test("CSV blank records before valid data cannot silently truncate an accepted import", async (t) => {
  isolate(t);
  const csv = ["客户名称,公司", ...Array.from({ length: 1010 }, () => ", "), "保留尾部真实行,虚构单位"].join("\n");
  const initial = await data<ImportView>(await upload("customers", "blanks.csv", csv));
  if (initial.batch.status === "failed") {
    assert.ok(initial.batch.error);
    assert.equal(initial.canCommit, false);
  } else {
    assert.ok(initial.rows.some(({ cells }) => cells[0] === "保留尾部真实行"), "末尾有效记录应出现在预览里");
    assert.equal((await data<ImportView>(await commit(initial))).batch.successCount, 1);
  }
});

function storedZip(name: string, content: string) {
  const filename = Buffer.from(name);
  const bytes = Buffer.from(content);
  const checksum = crc32(bytes);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(bytes.length, 18);
  local.writeUInt32LE(bytes.length, 22);
  local.writeUInt16LE(filename.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(bytes.length, 20);
  central.writeUInt32LE(bytes.length, 24);
  central.writeUInt16LE(filename.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + filename.length, 12);
  end.writeUInt32LE(local.length + filename.length + bytes.length, 16);
  return Buffer.concat([local, filename, bytes, central, filename, end]);
}

test("Yunke ZIP and bare HTML preserve send direction and message time without executing markup", async (t) => {
  isolate(t);
  const peer = "synthetic-peer";
  const account = "synthetic-employee";
  const timestamp = Date.parse("2026-11-10T09:00:00+08:00");
  const body = "我想先采购 24 箱咖啡滤包，请发样品和报价。";
  const message = { type: 1, messageType: "1", isDel: "0", roomid: "", wechatId: account,
    oriTalker: peer, mine: false, timestamp, text: body, msgSvrId: "900000000000000001" };
  const rows = [message, { ...message, mine: true, timestamp: timestamp + 10_000,
    text: "我会补一份样品和规格表。", msgSvrId: "900000000000000002" },
    ...Array.from({ length: 228 }, (_, index) => ({
      ...message, timestamp: timestamp - (index + 1) * 1000,
      text: `虚构历史消息 ${index + 1}`, msgSvrId: String(10_000 + index),
    })),
    { ...message, oriTalker: "other-peer", text: "另一位客户" },
    { ...message, isDel: "1", text: "撤回不导入" }, { ...message, type: 3, text: "语音不导入" }];
  const fixture = "<html><script>function loadData(){const arr = \n" + JSON.stringify(rows)
    + "\nconst wxInfo = \n" + JSON.stringify({ wechatId: account, friendId: peer, friendName: "虚构云客客户" })
    + "\nthrow new Error('脚本不可执行')\n}</script></html>";
  const zipped = storedZip("chat.html", fixture);
  const initial = await data<ImportView>(await upload("messages", "chat.zip", zipped));
  assert.equal(initial.batch.source, "云客聊天");
  const reopened = await data<ImportView>(await readImportRoute(request(`/api/imports/${initial.batch.id}`), context(initial.batch.id)));
  assert.equal(reopened.canCommit, true);
  assert.equal(reopened.counts.ready, 230);
  assert.equal(reopened.counts.unresolved, 0);
  assert.equal(reopened.newCustomerCount, 1);
  assert.equal(reopened.rows.filter((row) => row.createsCustomer).length, 1);
  assert.deepEqual(await data<Customer[]>(await listCustomerRoute(request("/api/customers"))), []);
  const done = await data<ImportView>(await commit(reopened));
  assert.equal(done.batch.successCount, 230);
  const customerId = done.rows[0].customerId;
  assert.ok(customerId);
  assert.ok(done.rows.every((row) => row.customerId === customerId));
  const timeline = (await readTimeline(customerId)).items;
  assert.deepEqual(timeline.slice(0, 2).map(({ kind }) => kind), ["sales", "customer"]);
  assert.equal(timeline[1].occurredAt, new Date(timestamp).toISOString());
  assert.equal(timeline[1].body, body);
  assert.ok((await analyze(customerId)).task);
  const repeat = await data<ImportView>(await upload("messages", "same.html", fixture));
  assert.equal(repeat.counts.skipped, 230);
  assert.equal(repeat.newCustomerCount, 0);
  assert.ok(repeat.rows.every(({ state }) => state === "duplicate"));

  const existing = await create({ name: "已有虚构客户" });
  const newPeer = await data<ImportView>(await upload("messages", "another.html", fixture.replaceAll(peer, "alternate-peer")));
  assert.equal(newPeer.newCustomerCount, 1, "名称相同的不同云客标识需要保持独立");
  const mapped = await preview(newPeer.batch.id, { ...newPeer.options,
    choices: { [newPeer.rows[0].rowNumber]: { action: "link", customerId: existing.id } } });
  assert.equal(mapped.newCustomerCount, 0);
  assert.equal(mapped.counts.ready, 230);
  const linked = await data<ImportView>(await commit(mapped));
  assert.ok(linked.rows.every((row) => row.customerId === existing.id));
  const invalid = await data<ImportView>(await upload("messages", "random.zip", storedZip("ordinary.html", "<p>not Yunke</p>")));
  assert.equal(invalid.batch.status, "failed");
  const truncated = await data<ImportView>(await upload("messages", "broken.zip", zipped.subarray(0, 60)));
  assert.equal(truncated.batch.status, "failed");
});
