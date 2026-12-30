# Kado Safety Identifier

检测发往 kado 端点（默认 `api.kado.so`）的 LLM 请求，自动为请求体注入轮询的
`safety_identifier` 字段，并把每次请求的时间与 token 用量追加到日志文件。

## 用户池

config 只配一个数量参数 `count`：

- 每次请求前检查池子，不足 `count` 就生成随机 `usr_xxxxxxxx` 补齐；
- 够则按数量轮流使用前 n 个（状态文件中多余的用户保留但不参与轮询）；
- 每个用户的信息（最近状态、最近 429 时间、连续 429 次数、累计请求数、
  最近使用时间）记录在用户名后面，持久化到状态文件（日志同目录
  `kado-users.json`）；
- 请求前检查状态：今天（UTC 0 点起）报过 429 的用户当天直接跳过，轮到它时
  改用下一个；跨 UTC 0 点后自动恢复可用；全员都被跳过时仍用轮询位用户，
  避免死锁。

## 错误自动切换

响应 429、408、5xx 以及网络异常时，先记日志（含错误体摘要），再换下一个用户
重发，最多尝试 `maxAttempts` 次（默认 3，含首次）。次数用尽仍失败则把最后
一个错误响应原样返回给调用方。其余 4xx（请求参数、鉴权等错误）不重试，直接
记日志并返回。SSE 流被上游中断时记 `status: "error"`，被调用方取消时记
`status: "canceled"`。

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
| `maxAttempts` | number | `3` | 单次请求最多尝试次数（含首次），错误时换用户重发，用尽返回最后错误响应 |
| `field` | string | `"safety_identifier"` | 注入的请求体字段名 |
| `logFile` | string | `"./kado-requests.log"` | JSONL 日志路径（相对路径基于进程工作目录） |

## 状态文件（kado-users.json）

```json
{
  "users": [
    { "name": "usr_9f81c2a0", "lastStatus": 200, "last429At": 0,
      "consecutive429": 0, "requests": 5, "lastUsedAt": "2026-01-01T12:00:00.000Z" }
  ]
}
```

## 请求日志格式（每行一个 JSON）

```json
{"time":"2026-01-01T12:00:00.000Z","model":"kado","user":"usr_9f81c2a0","attempt":1,"status":200,"durationMs":1234,"inputTokens":335,"outputTokens":3,"totalTokens":338}
```

字段：`time`（请求发起时间，ISO）、`model`、`user`（本轮注入的用户）、
`attempt`（第几次尝试）、`status`（HTTP 状态或 `"error"`）、`durationMs`、
错误时 `error`（错误体摘要，≤500 字符）、成功时 token 三项（上游未返回时缺省）。

## 使用

在 设置 → 模型 中把 provider baseURL 指向 `https://api.kado.so/v1`、模型
`kado`、填入 API key 即可；请求体无需手写用户字段，插件自动补。
