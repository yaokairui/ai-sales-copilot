# 聊天收件箱与跟进首页接口

本文记录已实现的本机 HTTP 接口。它覆盖「提交一位客户的聊天 → 批量确认 → 后台分析 → 查看跟进建议和原话」。微信客户端直接转发和企业微信会话存档的接入协议待验证。

## 地址与响应

本地开发默认使用 `http://127.0.0.1:3000`。真实客户数据仅允许从本机环回地址访问。浏览器请求需要符合当前工作台的来源检查。公开演示禁止写入，收件箱读取返回空列表。

- 成功响应为 `{"data": ...}`。失败响应为 `{"error":{"code":"...","message":"..."}}`。
- 记录、客户、分析及任务的 ID 均为 UUID。消息时间输出为带时区的 ISO 8601 时间。无时区的聊天原文及待办日历日期按 `Asia/Shanghai` 处理。
- `201` 表示提交聊天的请求已处理。请看返回的 `duplicate` 判断是否新建了收件箱记录。`202` 表示确认或重试请求已接受，分析状态需要另查。

## 1. 提交一段客户聊天

**`POST /api/inbox` → 201**

每次请求提交一位客户的单聊。同一批有多份文件时，客户端逐份提交，再统一确认。来源 `source` 取 `wechat`（个人微信，包括工作用个人号）或 `wecom`（企业微信）。

| 请求类型 | 字段与限制 |
| --- | --- |
| `application/json` | `source` 和 `transcript` 必填。`transcript` 最多 32,000 字符，可附 `name` 作为客户名称提示，最多 100 字符。 |
| `multipart/form-data` | `source` 和一个 `file` 必填。可选 `name` 最多 100 字符。支持微信分享 ZIP，最大 32 MiB；UTF-8 的 `.txt`、`.md` 和 `.csv` 最大 512 KiB。 |

文本支持微信流生成的 Markdown、微信聊天归档中解出的 TXT、有时间与发言人标记的逐行文字，以及包含 `时间,发送人,内容` 三列表头的 CSV。每份最多 1,000 条，单条正文最多 5,000 字符。可识别的非文字占位会跳过。缺少可解析的时间或发言人、没有可分析文字、识别出超过两位发言人时会拒绝该份输入。

微信分享 ZIP 须包含唯一的 `聊天记录.txt`，解压后最大 512 KiB。服务端核对归档条目以识别附件路径，在本机内存中读取正文。无法识别的压缩包或多个正文会被拒绝。

```bash
curl -sS 'http://127.0.0.1:3000/api/inbox' \
  -H 'Content-Type: application/json' \
  --data-binary '{"source":"wechat","name":"林经理","transcript":"2026-12-01 14:20 客户: 12 月 8 日请发 50 台采购报价\n2026-12-01 14:22 我: 好的"}'
```

返回 `data.chat`（下节所述的记录）和 `data.duplicate`。同来源、同一组解析后的消息会返回原记录及其当前状态。新增记录的状态为 `preview`。此时原文仅暂存在本机收件箱，尚未写入客户时间线或交给模型。

## 2. 读取与核对收件箱

**`GET /api/inbox` → 200**

返回 `data.entries` 与 `data.customers`。前者包含所有待确认、排队、分析中、失败的记录，以及最多 20 份近期已结束记录。后者为可选客户列表，每项含 `id`、`name`、`company`。

| 记录字段 | 含义 |
| --- | --- |
| `id`、`source`、`filename`、`name`、`createdAt` | 记录标识、来源、可空的文件名和会话名、接收时间。 |
| `customerId`、`status`、`error` | 归属客户、处理状态、失败描述。客户归属未确认时 `customerId` 为 `null`。 |
| `count`、`skippedCount`、`firstAt`、`lastAt` | 文字条数、跳过条数、第一条和最后一条消息的时间。确认后 `count` 表示保留的文字条数，`skippedCount` 还包括排除和去重的条数。 |
| `senders`、`suggestedName` | 发言人和名称提示。昵称仅用于核对，匹配客户时使用明确的 `customerId`。 |
| `hasSuggestedSalesSender`、`suggestedSalesSender` | 系统是否识别了销售方向，以及识别出的销售发言人。标记为 `true` 且发言人为 `null` 表示识别为仅客户发言。 |
| `rows` | 仅在 `preview` 下返回原文数组。每项含 `sender`、`occurredAt`、`body`。其他状态返回空数组。 |

**`DELETE /api/inbox/{id}` → 200** 移除待确认的记录，返回 `data.id`。只允许删除 `preview`。

## 3. 批量确认与后台分析

**`POST /api/inbox/confirm` → 202**

`consent` 必须为 `true`。客户端在提交前告知用户，模型会处理所选聊天及对应客户已入库的相关沟通、姓名、公司和备注。当前配置可以通过 `GET /api/health/ai` 查看。

```json
{
  "consent": true,
  "entries": [
    {
      "id": "11111111-1111-4111-8111-111111111111",
      "salesSender": "我",
      "target": { "action": "create", "name": "林经理" },
      "excluded": []
    }
  ]
}
```

- `entries` 可提交 1 至 25 份，每份 ID 唯一。已有客户用 `"target": {"action":"link","customerId":"实际客户 UUID"}`。
- `salesSender` 使用原发言人名称，只有保留记录全部来自同一位客户时才填 `null`。使用 `excluded` 排除原文行，索引从 0 开始，至少保留一条消息。
- 确认在一个数据库事务内写入客户及聊天。校验异常会回滚整次写入。返回的 `data.ids` 是这次完成确认的收件箱记录 ID，已处理记录会被跳过。
- 模型由后台按客户处理，同一客户当时排队的记录合并分析。每位客户独立成功或失败，模型失败时已经导入的记录仍保留。

用 `GET /api/inbox` 查看异步结果。页面在有任务进行时约每 3.5 秒读取一次。

| `status` | 含义 |
| --- | --- |
| `preview` | 等待归属与发言方向确认。 |
| `queued` / `running` | 等待后台处理 / 分析中。 |
| `analyzed` | 分析完成。是否产生待办建议取决于分析证据与客户状态。 |
| `failed` | 分析失败。查看 `error`，解决后可重试。 |
| `duplicate` | 本次归档没有新增消息。 |
| `blocked` | 客户处于限制联系状态，这批不运行分析。 |

**`POST /api/inbox/{id}` → 202** 重试失败的记录，无需请求体或重新上传。返回 `data.id`。只接受 `failed`，会把记录放回队列。

关闭本地程序会暂停后台工作。重新启动后读取收件箱会恢复排队任务。中断后仍显示为运行中的任务，需达到 5 分钟回收阈值才会重新排队。

## 4. 跟进首页、原话与任务确认

| 请求 | 行为 |
| --- | --- |
| `GET /api/follow-up-tasks` | 返回 `data[]`。每项含 `task`、`customerName`、`customerCompany`、`contactBlocked`、`purpose`、`provider`。可按 `customerId` 和 `bucket` 过滤。 |
| `GET /api/customers/{customerId}?insight={insightId}` | 返回对应客户和指定版本的 `insight`、`evidence` 原话等详情。用任务上的 `task.insightId` 定位。 |
| `PATCH /api/follow-up-tasks/{taskId}` | 请求 `{"action":"confirm","expectedUpdatedAt":"任务的最新 updatedAt"}` 确认建议，可传 `dueDate` 为 `YYYY-MM-DD`。确认后状态由 `proposed` 变为 `pending`。任务版本变化时刷新后重试。 |

`bucket` 支持 `proposed`、`today`、`upcoming`、`overdue`、`completed`、`ignored`。首页读取任务，过滤限制联系的客户，再依据状态和上海日历日期显示建议、今日任务与逾期任务。页面打开时会定期刷新。

## 常见错误

| HTTP | 示例错误码 | 处理 |
| --- | --- | --- |
| 400 | `INVALID_INPUT`、`INBOX_UNKNOWN_SENDER`、`INBOX_EMPTY_SELECTION` | 修正请求、发言方向或消息选取。 |
| 403 | `DEMO_READ_ONLY`、`LOCAL_ACCESS_REQUIRED`、`INVALID_ORIGIN` | 在本机正常工作台重新发起请求。 |
| 404 | `INBOX_NOT_FOUND`、`INSIGHT_NOT_FOUND` | 刷新收件箱或重新核对客户、任务与分析 ID。 |
| 409 | `INBOX_FULL`、`INBOX_ALREADY_CONFIRMED`、`INBOX_NOT_FAILED`、`TASK_CHANGED` | 先处理已有记录，或刷新后根据最新状态操作。 |
| 413 | `CHAT_FILE_SIZE`、`REQUEST_TOO_LARGE` | 缩小文件或分段提交。 |
| 422 | `INBOX_ARCHIVE_INVALID`、`INBOX_TRANSCRIPT_INVALID`、`INBOX_GROUP_CHAT`、`INBOX_TOO_MANY_MESSAGES` | 核对 ZIP、原文格式、单聊范围及条数。 |

## 下一阶段的接口

微信菜单直接转发、企微会话存档和外部通知目前尚未接入。[微信桌面转发接入协议草案](wechat-desktop-share-contract.md)约定了桌面接收组件如何复用本机收件箱接口，并列出用真实客户端生成的虚构样本需要验证的格式和字段。
