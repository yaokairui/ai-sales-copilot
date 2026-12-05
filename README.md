# AI Sales Copilot v0.2

AI Sales Copilot 是一个本地销售工作台。AI Customer Copilot 把客户资料、沟通记录和待办连在一起。AI Content Studio 根据产品素材生成三个面向不同营销目标的中文版本。

- **跟进首页** `/` 显示待确认的 AI 建议、今日任务及逾期任务。建议可打开对应分析和聊天原文。
- **聊天收件箱** `/inbox` 接收销售选定的单聊，批量确认后由后台分析。失败的记录可以原地重试。
- **客户管理** `/customers` 支持新建、编辑、归档与筛选。`/customers/[id]` 汇总客户资料、原始沟通、AI 分析、任务和活动记录。
- **数据导入** `/imports` 支持 XLSX、XLS、CSV 和 HTML 表格。先映射、预览、检查重复和异常，再确认写入。未匹配的聊天可以关联客户、创建客户或跳过。
- **跟进任务** `/follow-ups` 提供待确认、今日待跟进、即将到期、已逾期和历史状态。销售可以调整日期和话术、确认、延期、完成或忽略。
- **沉睡客户** `/dormant` 默认筛选 15 个上海自然日无有效互动的客户，支持分析、生成唤醒话术及跟进任务。

- **创作台** `/studio` 支持拖拽或点击上传、预览、替换、移除与排序。每条内容最多 5 张 JPG、PNG 或 WEBP，单张最多 10 MB。
- **文案结果** 提供专业可信、自然分享、营销转化三个版本。可以编辑标题、正文、标签和行动引导，整篇复制，或重生成一个版本及全部版本。
- **历史记录** `/history` 自动保存生成结果，支持按平台筛选、查看、再次编辑、复制和删除。
- **模型设置** `/settings` 显示运行模式、配置状态和文本与图片模型。实际连接测试使用合成探针，可能产生少量用量。

## 界面预览

截图来自桌面与移动视口的真实 Chromium 渲染。客户、沟通内容和 AI 分析均为虚构测试数据。

| 页面 | 桌面端 | 移动端 |
| --- | --- | --- |
| 客户管理 | [截图](docs/screenshots/desktop-customer-list.png) | [截图](docs/screenshots/mobile-customer-list.png) |
| 客户详情 | [截图](docs/screenshots/desktop-customer-detail.png) | [截图](docs/screenshots/mobile-customer-detail.png) |
| 跟进任务 | [截图](docs/screenshots/desktop-customer-follow-ups.png) | [截图](docs/screenshots/mobile-customer-follow-ups.png) |
| 沉睡客户 | [截图](docs/screenshots/desktop-customer-dormant.png) | [截图](docs/screenshots/mobile-customer-dormant.png) |
| 导入预览 | [截图](docs/screenshots/desktop-customer-imports.png) | [截图](docs/screenshots/mobile-customer-imports.png) |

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

打开 [客户管理](http://127.0.0.1:3000/customers) 或 [内容创作](http://127.0.0.1:3000/studio)。点击「载入示例」可填入虚构的咖啡豆素材。Mock 版本、历史预览与剪贴板文案均保留演示标记。

## 本地模式与公开演示

默认本地模式从环回地址提供客户资料。真实模式的客户数据和原始导入文件存放在本地 SQLite。开启公网访问和储存真实客户数据前，需先加入身份验证、访问控制和数据隔离。

设置服务端环境变量 `APP_MODE=demo` 后启动应用可浏览公开演示。该模式将数据库和素材路径切换到 `DATA_DIR/public-demo/` 并强制使用 Mock。客户区从程序内置的虚构样本生成资料、沟通和待确认任务，客户 API 写入和文件上传仅在本地模式可用。默认的启动命令仍绑定环回地址。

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

## 客户数据与 AI 分析

### 把选中的微信聊天放进收件箱

1. 每位客户选一段一对一的业务聊天。有微信分享生成的 ZIP 时可直接上传，也可用微信流的「沉淀到文件夹」生成 Markdown，或提交已有的 TXT。也可以粘贴带时间及发言人的文字，例如 `2026-12-01 14:20 客户: 请发我 50 台报价`。CSV 格式使用 `时间,发送人,内容` 三列表头。
2. 在「聊天收件箱」选择来源，加入多份文件或逐段粘贴。每份 ZIP 最多 32 MiB，聊天正文最多 512 KiB、1,000 条消息。同一来源有多段聊天使用相同销售昵称时，可以一次填写，再核对同名客户的归属。展开原文可以去掉不需要分析的消息。
3. 点一次「确认并分析」。本地程序在后台分析，首页会陆续出现建议。确认建议后，首页会按任务日期显示到期与逾期。退出本地程序会暂停处理，重新启动后打开收件箱可继续。

网页收件箱支持文件和粘贴。桌面组件见 [macOS](desktop/macos/README.md) 和 [Windows](desktop/windows/README.md) 的开发说明。微信和企微客户端的直接转发须按设备验证。个人微信增量自动同步以及外部推送通知属于独立接入。

- `drizzle/0003_romantic_wither.sql` 增量创建十张客户业务表。原数据库继续使用 `data/studio.sqlite`。关联记录以 UUID 作为主键，时间戳存 UTC，任务日历日期与 15 天沉睡筛选按 `Asia/Shanghai` 解释。
- 导入后以来源限定外部 ID 的范围。客户优先按外部 ID、其次按手机号识别。同名同公司的记录需要人工确认。聊天去重使用来源外部消息 ID 和客户、方向、时间、正文的指纹。文件预览保留原文件、解析结果及每行状态，确认时会在事务内重新核对预览。
- 每批上限 4 MB、1,000 条数据、64 列。工作簿读取首张工作表，CSV 支持 UTF-8 和带 BOM 的 UTF-16，HTML 支持带表头的通用数据表。原始 HTML 无法识别时可查看提取的可见文本。公开演示的客户数据来自虚构样本。
- 客户分析沿用当前文本模型，使用近期至多 100 条聊天、人工有效沟通、部分历史记录摘录和历史分析参考。真实调用前会显示所发送的数据类别，独立的联系方式字段留在本地。分析使用 Zod 校验、上下文预算和证据 ID，模型用量写入 `ai_usage` 的 `customer_analysis` 任务。
- 原始沟通是事实依据。采购意向、潜在价值和置信度来自 AI。系统根据消息的上海日历日期解析相对时间，把区间推算及模型建议标记为需确认。跟进建议先保存为 `proposed`，由销售确认后进入 `pending`。沉睡客户的唤醒分析先生成草稿，销售再建立跟进建议。发送客户消息由销售在自己的沟通渠道完成。
- 客户回复、有效电话或拜访等活动会更新有效互动时间。销售单向消息只更新最近消息时间。拒联、关闭、归档和互动数据缺失各自保留明确状态。

云客「导出聊天记录」生成的 ZIP 可以直接上传，单独的云客 HTML 请选「聊天记录」再上传。首版只导入可确认时间、身份及发送方向的单聊文字，跳过语音、图片、系统通知与撤回。解析后直接显示预览。同一云客标识的记录会归入已关联的客户，或整组列为待新建客户。预览中可改为匹配已有客户，点击一次「确认导入」即可写入。同来源重复消息会跳过。不运行导出网页的脚本，不自动发送。上传上限 4 MB，单批最多 1000 条文字；超出请缩短日期范围或减少勾选客户。企业微信会话存档、云客 API、实时提醒、超时提醒、微信发送和多租户属于后续范围。

## API

批量分析的请求示例、处理状态及重试方式见[聊天收件箱与跟进首页接口](docs/customer-chat-api.md)。

| 请求 | 行为 |
| --- | --- |
| `GET /api/customers`、`POST /api/customers` | 查询客户及意向、创建客户。 |
| `GET /api/customers/[id]`、`PATCH /api/customers/[id]` | 读取详情、编辑状态及资料。 |
| `GET /api/customers/[id]/messages`、`POST /api/customers/[id]/messages` | 用 `before` 翻页读取时间线、添加沟通。 |
| `POST /api/customers/[id]/analyze` | 明确同意后生成跟进或唤醒分析。 |
| `GET /api/customers/dormant` | 返回沉睡名单与缺少互动数据的客户。 |
| `GET /api/inbox`、`POST /api/inbox` | 读取收件箱，或暂存一段客户聊天。 |
| `POST /api/inbox/confirm` | 批量确认归属及分析范围，交给后台处理。 |
| `POST /api/inbox/[id]`、`DELETE /api/inbox/[id]` | 重试分析失败的记录，或移除待确认的记录。 |
| `GET /api/imports`、`GET /api/imports/[id]` | 列出近期批次、读取批次详情。 |
| `POST /api/imports/preview` | 上传文件解析，或用 JSON 更新字段映射和行决策。 |
| `POST /api/imports/[id]/commit` | 用最新预览凭证确认批量写入。 |
| `GET /api/follow-up-tasks`、`POST /api/follow-up-tasks` | 读取待办、从现有分析建立建议。 |
| `PATCH /api/follow-up-tasks/[id]` | 确认、修改、延期、完成或忽略。 |
| `GET /api/dashboard/customer-summary` | 返回客户、待跟进和沉睡计数。 |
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

单元及 API 测试通过本地 HTTP 测试服务验证真实 Responses 请求结构、错误路径和用量记录。浏览器套件启动生产构建，以隔离数据库和明确标记的 Mock 跑桌面与移动端。配置自有 API Key 后可以在模型设置执行供应商连接测试。安装了桌面 Chrome 时可设置 `BROWSER_CHROME_CHANNEL=chrome` 复用该浏览器。
