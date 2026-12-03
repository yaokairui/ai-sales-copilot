# AI Sales Copilot v0.1

AI Content Studio 是一个本地运行的营销内容工作台。上传产品图片，输入卖点并选择发布平台，即可生成三个针对不同营销目标的中文版本。

- **创作台** `/studio` 支持拖拽或点击上传、预览、替换、移除与排序。每条内容最多 5 张 JPG、PNG 或 WEBP，单张最多 10 MB。
- **文案结果** 提供专业可信、自然分享、营销转化三个版本。可以编辑标题、正文、标签和行动引导，整篇复制，或重生成一个版本及全部版本。
- **历史记录** `/history` 自动保存生成结果，支持按平台筛选、查看、再次编辑、复制和删除。
- **模型设置** `/settings` 显示运行模式、配置状态和文本与图片模型。实际连接测试使用合成探针，可能产生少量用量。

## 界面预览

桌面端和移动端截图来自真实 Chromium 浏览器运行。示例内容处于明确标记的 Mock 演示模式。

| 桌面端 | 移动端 |
| --- | --- |
| ![桌面端内容创作结果](docs/screenshots/desktop-studio.png) | ![移动端内容创作结果](docs/screenshots/mobile-studio.png) |

## 本地启动

需要 Node.js 24 和 pnpm 11。首次安装若未找到对应平台的 SQLite 原生预编译包，安装程序会用本机的 C++ 构建工具编译。

```bash
pnpm install --frozen-lockfile
```

复制环境变量示例后，默认可以用明确标记的 Mock 模式启动。

```bash
# macOS / Linux
cp .env.example .env.local
```

```powershell
# Windows PowerShell
Copy-Item .env.example .env.local
```

```bash
pnpm db:migrate
pnpm dev
```

打开 [http://127.0.0.1:3000/studio](http://127.0.0.1:3000/studio)。点击「载入示例」可填入虚构的咖啡豆素材。Mock 版本、历史预览与剪贴板文案均保留演示标记。

## 配置真实 AI

在服务端 `.env.local` 中填写 Key 和模型 ID，重启后打开「模型设置」测试连接。

| 环境变量 | 用途 |
| --- | --- |
| `AI_PROVIDER` | 默认 `deepseek`，也可设为 `openai`。 |
| `AI_MOCK_ENABLED` | 选定供应商缺少 Key 时，设为 `1` 显式启用演示。配置真实 Key 后使用真实服务，接口失败时直接报告错误。 |
| `DEEPSEEK_API_KEY`、`OPENAI_API_KEY` | 所选供应商独立签发的服务端密钥。ChatGPT Plus 的订阅账单与 OpenAI API 分开。 |
| `DEEPSEEK_MODEL`、`OPENAI_MODEL` | 文本生成模型 ID。示例配置采用经济的非思考 DeepSeek Flash。 |
| `DEEPSEEK_VISION_MODEL`、`OPENAI_VISION_MODEL` | 图片理解模型 ID。留空沿用文本模型，所选模型需要支持图片输入。 |
| `DEEPSEEK_BASE_URL`、`OPENAI_BASE_URL` | 可选的 Responses API 兼容服务地址。留空使用所选供应商的官方地址。 |
| `AI_PRICES_USD_PER_MILLION` | 按 `供应商:模型` 配置每百万 Token 的美元费率，字段为 `input`、`cachedInput`、`output`。 |
| `DATA_DIR` | 本地持久化路径，默认 `data/`。 |

DeepSeek 的示例价格采用 Flash 峰时费率估算。模型名称、支持能力和价格以 [DeepSeek 模型与价格](https://api-docs.deepseek.com/quick_start/pricing/) 和 [OpenAI 模型目录](https://developers.openai.com/api/docs/models) 为准。

## 架构与数据

```text
src/app/              Next.js App Router 页面与 Node.js API
src/components/       创作台、历史、模型设置及共用 UI 组件
src/lib/contracts.ts  请求校验与前后端契约
src/lib/server/        素材、生成、历史和进度流
src/lib/ai/            Provider 选择、Responses 客户端、Prompt 和 Zod 校验
src/lib/db/            Drizzle 表结构和 SQLite 连接
drizzle/              版本化数据库迁移
tests/                AI 单元、API 和真实 Chromium 浏览器测试
```

浏览器上传后，Sharp 校验真实格式、纠正方向并转成最长边 1600 像素的 WebP。应用通过随机素材 ID 提供受控预览。优化后的图片存放在 `data/uploads/`，SQLite 存放在 `data/studio.sqlite`。生成请求与单版或全量重生成通过 NDJSON 回传实际处理阶段。成功后通过事务写入文案、素材顺序和来源。编辑及重生成使用记录版本抵御过时标签页的覆盖。

图片只发送给视觉模型。处理后的内容哈希、服务地址、视觉契约版本和模型共同确定缓存命名空间。首次获得结构化图片观察后，文本模型只接收观察和当前输入。输入长度与输出 Token 有上限，结构化结果校验失败最多重试一次。Mock 不调用外部模型，也不会填充真实视觉缓存。删除历史记录时，应用继续保留其它历史或活跃草稿使用的图片。未保存的草稿图片保留最多七天的草稿引用，之后在后续上传时清理已过期且无其它引用的素材。

`ai_usage` 保存每次外部尝试所报告的输入、缓存命中输入和输出 Token，以及按配置计算的估算成本。未配置对应费率或供应商未返回用量时，估算字段为空。费用以供应商账单为准。可在本地 SQLite 中查询：

```sql
SELECT created_at, task, provider, model, status, input_tokens,
       cached_input_tokens, output_tokens, estimated_cost_usd
FROM ai_usage
ORDER BY created_at DESC;
```

应用按单用户、环回地址运行。图片有可能被发送给已配置供应商，首次上传前会显示说明。运行目录中的业务数据由 Git 忽略。

## API

| 请求 | 行为 |
| --- | --- |
| `POST /api/assets` | multipart 字段 `files`，上传、校验、优化。 |
| `GET /api/assets/[id]`、`DELETE /api/assets/[id]` | 读取优化后的图片，或释放未使用的素材。 |
| `POST /api/generations` | 写入三版文案，返回 NDJSON 进度及结果。 |
| `GET /api/generations` | 列出历史，可用 `platform` 筛选、`before` 翻页。 |
| `GET /api/generations/[id]` | 读取完整历史。 |
| `PATCH /api/generations/[id]` | 保存指定版本，页面提交 `expectedUpdatedAt`。 |
| `POST /api/generations/[id]/regenerate` | 重生成全部或指定 `variantType`，支持记录版本检查。 |
| `DELETE /api/generations/[id]` | 永久删除记录及无其他引用的图片。 |
| `GET /api/health/ai`、`POST /api/health/ai` | 查看配置状态、执行真实连接探针。 |

普通 JSON 响应使用 `{data}` 或 `{error:{code,message}}`。进度流发送 `progress`、`result` 和 `error` 事件。上传和首次生成可带 `X-Asset-Draft` UUID 区分浏览器标签页的未保存素材。

## 验证与生产运行

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm exec drizzle-kit check
pnpm build
pnpm exec playwright install chromium
pnpm test:browser
pnpm start
```

单元及 API 测试通过本地 HTTP 测试服务验证真实 Responses 请求结构、错误路径和用量记录。浏览器套件启动生产构建，以隔离数据库和明确标记的 Mock 跑桌面与移动端。配置自有 API Key 后可以在模型设置执行供应商连接测试。
