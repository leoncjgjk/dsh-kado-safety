# Kado Safety Identifier

[![npm](https://img.shields.io/npm/v/dsh-kado-safety?label=npm&color=CB3837&logo=npm&logoColor=white)](https://www.npmjs.com/package/dsh-kado-safety)

一个 DSH（DeepSeek Harness）插件：拦截发往 kado 端点（默认 `api.kado.so`）的 LLM 请求，自动为请求体注入轮询的 `safety_identifier`，在 429/408/5xx 或网络异常时换用户重试，并把每次尝试的时间与 token 用量追加到日志文件。

## 功能

- 轮询注入：按 `count` 维护虚拟用户池，自动补齐并轮流使用前 n 个 `usr_xxxxxxxx`
- 429 避让：解析 429 响应里的 `Resets at` 或 `Retry-After` 得到重置时间，未到重置时间的用户跳过；全员跳过时只尝试一次即提前结束
- 错误自动切换：仅 429、408、5xx 与网络异常会换下一个用户重发，最多尝试 `maxAttempts` 次（含首次，默认 0 表示自动管理：`ceil(count / 2)`）；其余 4xx 直接记日志并返回
- 轮询游标：`cursor` 随用户池持久化到状态文件，重启后从上次位置继续；429 结果立即落盘，其余结果在请求收尾时统一写一次。游标移动方式由 `rotateMode` 控制：默认 `failure` 仅当前用户请求失败时前移，`request` 每次请求后自动前移
- 错误说明：最终失败时在官方错误原文前附加 `[kado-safety] ...` 运行说明（尝试次数、各用户结果、停止原因、是否全员 429、重置时间）；覆盖 JSON、纯文本、空错误体与网络异常抛错，JSON content-type 下空或非法错误体会包成合法 JSON 外壳，AbortError 不重试
- 用量日志：每次尝试记录时间、模型、用户、状态、耗时与 token 用量（JSONL）
- 状态持久化：用户池与状态保存在日志同目录的 `kado-users.json`

## 安装

从 npm 安装：

```sh
dsh plugin --profile web add dsh-kado-safety
```

也可以在 DSH 的插件页「发现」中搜索 `dsh-kado-safety` 后一键安装。

本地开发时可以在 DSH profile 的 `package.json` 中添加 link 依赖和 bundle：

```json
{
  "dependencies": {
    "dsh-kado-safety": "link:<本机插件目录>"
  },
  "dsh": {
    "profile": {
      "bundles": ["dsh-kado-safety"]
    }
  }
}
```

插件目录自带的 `cordis.patch.yml` 会以默认配置插入 `kado-safety` 行；需要自定义时可在 DSH 的 **设置 → 插件 → Kado 安全标识注入 → 设置** 页直接修改并保存（字段均为 volatile，立即生效），或在 profile 的 `cordis.patch.yml` 里按 `id: kado-safety` 覆盖。

## 配置

| 键 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `hosts` | string[] | `["api.kado.so"]` | 匹配的主机名（精确匹配或子域匹配） |
| `count` | number | `5` | 虚拟用户数量；不足自动随机补齐，多出的保留但不参与轮询 |
| `maxAttempts` | number | `0` | 单次请求最多尝试次数（含首次）；`0` 表示自动管理，按虚拟用户数量 / 2 向上取整 |
| `rotateMode` | string | `"failure"` | 轮询游标移动方式：`failure` 当前用户请求失败才移动（默认）；`request` 每次请求后自动移动 |
| `field` | string | `"safety_identifier"` | 注入的请求体字段名 |
| `logFile` | string | `"./kado-requests.log"` | JSONL 日志路径，相对路径基于进程工作目录 |

以上 6 项均标记为 `volatile()`，可在插件设置页热更新：`hosts` 逗号分隔；`count` 需为 ≥1 的整数；`maxAttempts` 需为 ≥0 的整数（0 表示自动：`ceil(count / 2)`）；`rotateMode` 在基础设置中以切换按钮呈现，只接受 `failure` / `request`；修改 `logFile` 会自动切换日志文件并重新加载同目录的 `kado-users.json`。设置页分「基础设置 / 高级设置」两个可折叠分区，下方展示当前本地记录的用户状态，并提供带二次确认的「清除用户状态」与「完全重置记录」操作；完全重置前会把当前状态备份到同目录 `kado-users.backup.json`（只保留最新一份），表格左下角可查看备份时间并手动恢复；状态表最后一列显示各用户当日（UTC）token 估算值（汇总当日请求日志得出）。

示例：

```yaml
- id: kado-safety
  name: "dsh-kado-safety"
  config:
    hosts:
      - api.kado.so
    count: 5
    maxAttempts: 0
    rotateMode: failure
    field: safety_identifier
    logFile: ./kado-requests.log
```

## 请求日志（每行一个 JSON）

```json
{"time":"2026-01-01T12:00:00.000Z","model":"kado","user":"usr_9f81c2a0","attempt":1,"status":200,"durationMs":1234,"inputTokens":335,"outputTokens":3,"totalTokens":338}
```

字段：`time`（请求发起时间，ISO）、`model`、`user`（本轮注入的用户）、`attempt`、`status`（HTTP 状态或 `"error"` / `"canceled"`）、`durationMs`、错误时 `error`（错误体摘要，≤500 字符）与可选 `errorCode`、成功时 token 三项（上游未返回时缺省）。

## 状态文件（`kado-users.json`，与日志同目录）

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

## 工作机制

插件加载时包一层 `globalThis.fetch`，所有发往匹配主机的请求都会经过插件：注入用户 → 转发 → 观测响应（SSE 逐行解析 `data:` 提取 usage/model；非流式克隆读取）→ 更新用户状态并写日志。插件禁用/卸载时恢复原 fetch。更多细节见 [docs/DETAIL.md](docs/DETAIL.md)。

## License

[MIT](LICENSE)
