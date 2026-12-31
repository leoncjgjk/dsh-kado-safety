# Kado Safety Identifier

检测发往 kado 端点（默认 `api.kado.so`）的 LLM 请求，自动为请求体注入轮询的
`safety_identifier` 字段，并把每次请求的时间与 token 用量追加到日志文件。

## 用户池

config 只配一个数量参数 `count`：

- 每次请求前检查池子，不足 `count` 就生成随机 `usr_xxxxxxxx` 补齐；
- 够则按数量轮流使用前 n 个（状态文件中多余的用户保留但不参与轮询）；
- 每个用户的信息（最近 HTTP 状态、最近结果、最近 429 时间与重置时间、连续
  429 次数、累计请求数、最近使用时间）记录在用户名后面，持久化到状态文件
  （日志同目录 `kado-users.json`）；
- 请求前检查状态：429 且未到重置时间的用户跳过，轮到它时改用下一个；重置
  时间优先从 429 响应体 `Resets at <ISO>` 或 `Retry-After` 头解析，解析不到
  则回退到下一个 UTC 0 点；全员都被跳过时仍用轮询位用户尝试一次，但 429 后
  不再继续重试；
- 轮询游标 `cursor` 与用户池一起持久化，重启后从上次位置继续；429 结果
  立即落盘，其余结果（成功、网络异常、流结束或取消）在请求收尾时统一写一次。

## 错误自动切换

响应 429、408、5xx 以及网络异常时，先记日志（含错误体摘要与解析到的
`error.code`），再换下一个用户重发，最多尝试 `maxAttempts` 次（含首次；默认
0 表示自动管理，按虚拟用户数量 / 2 向上取整）。`workspace_daily_user_limit` 等 429 仍会换用户重试（其他已入槽用户
可能可用）；若所有用户当日都已 429，则在本次尝试后提前结束，不再连发。
最终错误响应会在官方错误原文（JSON 的 `error.message`，兼容 `message` /
`detail` 字段、纯文本与空错误体）前附加插件运行说明，例如 `[kado-safety]
本次请求经插件转发，共尝试 2 次：usr_a → 429 (workspace_daily_user_limit)；
usr_b → 429 (workspace_daily_user_limit)。用户池 5 个用户当日均已 429
（配额耗尽）；相关 429 重置时间 ...，已提前结束重试。上游原文：`。原始
content-type 为 JSON 但错误体为空或无法解析时，会包成合法 JSON
`{"error":{"message":"...","type":"upstream_error"}}` 返回。说明中会标明停止
原因：`all_skipped`（全员 429）、`max_attempts`（用尽尝试次数）、
`non_retryable`（不可重试状态码）或 `aborted`（调用方取消）。网络异常最终
抛出时同样在异常 message 前附加说明（带 `上游异常：`），AbortError 不再重试。
其余 4xx（请求参数、鉴权等错误）不重试，直接记日志并返回（同样带说明）。
SSE 响应已开始传输后无法改写响应体，流中断只记日志与状态。

状态字段：`lastStatus` 只记录 HTTP 数字状态；网络异常、流中断、被取消等非
HTTP 结果记入 `lastOutcome`（`"error"` / `"canceled"`）。SSE 流被上游中断
时日志记 `status: "error"`，被调用方取消时记 `status: "canceled"`。

## 工作机制

插件加载时包一层 `globalThis.fetch`。pi-ai 的 OpenAI 适配器在每次请求时构造
OpenAI SDK client 并取当时的全局 fetch，因此所有发往匹配主机的请求都会经过
插件：注入用户 → 转发 → 观测响应（SSE 逐行解析 `data:` 提取 usage；非流式
克隆读取）→ 更新用户状态并写日志。插件禁用/卸载时恢复原 fetch。

## 配置（cordis.patch.yml 中 `kado-safety` 行）

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `hosts` | string[] | `["api.kado.so"]` | 匹配的主机名（精确匹配或子域匹配） |
| `count` | number | `5` | 虚拟用户数量；不足自动随机补齐 |
| `maxAttempts` | number | `0` | 单次请求最多尝试次数（含首次）；`0` 表示自动管理，按虚拟用户数量 / 2 向上取整（`ceil(count / 2)`） |
| `rotateMode` | string | `"failure"` | 轮询游标移动方式：`failure` 当前用户请求失败才移动（默认）；`request` 每次请求后自动移动 |
| `field` | string | `"safety_identifier"` | 注入的请求体字段名 |
| `logFile` | string | `"./kado-requests.log"` | JSONL 日志路径（相对路径基于进程工作目录） |

以上字段均为 `volatile()`，可在 DSH 的 设置 → 插件 → Kado 安全标识注入 → 设置
页编辑并保存（`client.js` 注册 `plugins.bundle.config` 表单，持久化到 profile
patch），修改后热生效。修改 `logFile` 时插件会先将旧状态保存到旧路径，再切换
日志并重新加载新目录的 `kado-users.json`。设置表单下方会展示当前本地记录的
用户状态（Host 通过只读路由 `GET /kado-safety/users` 返回快照，需已认证且为
owner，页面支持自动/手动刷新），表格下方提供两个带二次确认警告的操作：
「清除用户状态」保留用户名与轮询游标、把各用户字段恢复默认
（`POST /kado-safety/users/clear-state`）；「完全重置记录」会先把当前状态备份到
同目录的 `kado-users.backup.json`（只保留最新一份），再清空全部用户与游标
（`POST /kado-safety/users/reset`），下次请求会重新补齐用户池。表格左下角会
显示最近一次备份的时间，可点击手动恢复（`POST /kado-safety/users/restore`，
恢复后备份文件仍保留，可再次恢复）。状态表最后一列为当日（UTC）Token 估算
值，由 Host 汇总当日请求日志中各用户的 `totalTokens`（缺失时用
`inputTokens + outputTokens`）得出。

## 状态文件（kado-users.json）

```json
{
  "users": [
    { "name": "usr_9f81c2a0", "lastStatus": 200, "lastOutcome": null,
      "last429At": 0, "last429ResetAt": 0, "consecutive429": 0, "requests": 5,
      "lastUsedAt": "2026-01-01T12:00:00.000Z" }
  ],
  "cursor": 1
}
```

## 请求日志格式（每行一个 JSON）

```json
{"time":"2026-01-01T12:00:00.000Z","model":"kado","user":"usr_9f81c2a0","attempt":1,"status":200,"durationMs":1234,"inputTokens":335,"outputTokens":3,"totalTokens":338}
```

字段：`time`（请求发起时间，ISO）、`model`、`user`（本轮注入的用户）、
`attempt`（第几次尝试）、`status`（HTTP 状态或 `"error"` / `"canceled"`）、
`durationMs`、错误时 `error`（错误体摘要，≤500 字符）与可选的 `errorCode`
（解析到的上游 `error.code`）、成功时 token 三项（上游未返回时缺省）。

## 使用

在 设置 → 模型 中把 provider baseURL 指向 `https://api.kado.so/v1`、模型
`kado`、填入 API key 即可；请求体无需手写用户字段，插件自动补。
