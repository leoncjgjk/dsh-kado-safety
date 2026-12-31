/**
 * kado-safety — 检测发往 kado 端点的请求，自动注入轮询的 safety_identifier，
 * 并记录每次请求的时间与 token 用量。
 *
 * 用户池：config 只配数量 `count`。请求前检查池子，不足就生成随机
 * usr_xxxxxxxx 补齐；够则按数量轮流使用前 n 个。每个用户的信息（最近状态、
 * 429 时间与重置时间、累计请求数等）记录在用户名后面并持久化到状态文件；
 * 请求前检查这些状态，429 且未到重置时间（解析 429 响应里的 Resets at 或
 * Retry-After，解析不到则回退到下一个 UTC 0 点）的用户跳过。
 *
 * 错误自动切换：响应 429、408、5xx 或网络异常时，先记日志，再换下一个用户
 * 重发，最多尝试 maxAttempts 次（默认 0，自动按 ceil(count / 2)，含首次）；其余 4xx（参数/鉴权错误）
 * 不重试，直接返回。全员都被跳过时本次 429 后提前结束重试；最终错误响应会
 * 在官方错误原文前附加插件运行说明。
 *
 * 机制：包一层 globalThis.fetch。OpenAI SDK（pi-ai 适配器）在每次请求时构造
 * client 并取当时的全局 fetch，因此插件加载后所有发往匹配主机的请求都会经过
 * 这里：JSON 请求体被补上轮询用户，响应流被观测以提取 usage 与耗时。
 * 插件卸载时恢复原 fetch。
 *
 * @module dsh-kado-safety
 */
import z from '@deepseek-ai/schemastery';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

export const Config = z.object({
  /** 匹配的主机名（精确匹配或子域匹配）。默认 api.kado.so。 */
  hosts: z.array(z.string()).default(['api.kado.so']).volatile(),
  /** 虚拟用户数量。请求前检查，不足自动随机补齐，够则轮流使用前 n 个。 */
  count: z.number().step(1).min(1).default(5).volatile(),
  /** 单次请求最多尝试次数（含首次）；0 表示自动管理（按虚拟用户数量 / 2 向上取整）。 */
  maxAttempts: z.number().step(1).min(0).default(0).volatile(),
  /** 轮询游标移动方式：failure=当前用户请求失败才移动（默认）；request=每次请求后自动移动。 */
  rotateMode: z.string().default('failure').volatile(),
  /** 注入的请求体字段名。默认 safety_identifier。 */
  field: z.string().default('safety_identifier').volatile(),
  /** 请求日志（JSONL）输出路径，相对路径基于进程工作目录；用户状态文件存于同目录 kado-users.json。 */
  logFile: z.string().default('./kado-requests.log').volatile(),
});

const DEFAULT_HOSTS = ['api.kado.so'];
const DEFAULT_COUNT = 5;
/** 0 表示自动：ceil(虚拟用户数量 / 2)。 */
const DEFAULT_MAX_ATTEMPTS = 0;
const DEFAULT_ROTATE_MODE = 'failure';
/** 最近报 429 的用户跳过冷却期（毫秒）；跨日重置前保留兜底冷却。 */
const COOLDOWN_MS = 30_000;
const DAY_MS = 86_400_000;
/** 当日 429 用户跳过的 UTC 日起点（毫秒）。 */
const utcDayStart = (now) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
const nextUtcMidnight = (now) => utcDayStart(now) + DAY_MS;
/** 日志中错误体的最大长度。 */
const ERROR_BODY_MAX = 500;

/** 解析上游错误体里的 error.code 与 message。 */
const parseErrorInfo = (text) => {
  try {
    const obj = JSON.parse(text);
    const err = obj?.error && typeof obj.error === 'object' ? obj.error : obj;
    const code = err?.code !== undefined && err?.code !== null ? String(err.code) : undefined;
    const message = typeof err?.message === 'string' ? err.message : '';
    return { code, message };
  } catch {
    return { code: undefined, message: text };
  }
};

/** 从 429 响应体/头解析重置时间；解析不到返回 0（调用方回退到下一个 UTC 0 点）。 */
const parseResetAt = (text, message, headers) => {
  const match = /Resets at\s+(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/i.exec(message || text);
  if (match) {
    const at = Date.parse(match[1]);
    if (Number.isFinite(at)) return at;
  }
  const retryAfter = headers?.get?.('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Date.now() + seconds * 1000;
  }
  return 0;
};

const randomUser = () => `usr_${randomBytes(4).toString('hex')}`;

const freshState = (name) => ({
  name,
  lastStatus: 0,
  lastOutcome: null,
  last429At: 0,
  last429ResetAt: 0,
  consecutive429: 0,
  requests: 0,
  lastUsedAt: null,
});

export async function apply(ctx, config = {}) {
  /** 兼容 volatile 引用（.get()）与直接传入的普通配置值。 */
  const read = (value, fallback) => {
    const raw = typeof value?.get === 'function' ? value.get() : value;
    return raw === undefined || raw === null ? fallback : raw;
  };
  const currentHosts = () => {
    const raw = read(config.hosts, DEFAULT_HOSTS);
    const list = (Array.isArray(raw) && raw.length ? raw : DEFAULT_HOSTS)
      .map((h) => String(h).trim().toLowerCase())
      .filter(Boolean);
    return list.length ? list : DEFAULT_HOSTS;
  };
  const currentCount = () => {
    const n = Number(read(config.count, DEFAULT_COUNT));
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_COUNT;
  };
  const configuredMaxAttempts = () => {
    const n = Number(read(config.maxAttempts, DEFAULT_MAX_ATTEMPTS));
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_MAX_ATTEMPTS;
  };
  const currentMaxAttempts = () => {
    const configured = configuredMaxAttempts();
    if (configured === 0) return Math.max(1, Math.ceil(currentCount() / 2));
    return configured;
  };
  const currentRotateMode = () => (read(config.rotateMode, DEFAULT_ROTATE_MODE) === 'request' ? 'request' : 'failure');
  const currentField = () => String(read(config.field, 'safety_identifier') || 'safety_identifier');
  const currentLogFile = () => String(read(config.logFile, './kado-requests.log') || './kado-requests.log');
  let logFile = currentLogFile();
  let stateFile = join(dirname(logFile), 'kado-users.json');

  // 加载用户池与状态（信息记录在用户名后面，cursor 一起持久化）
  let pool = [];
  let cursor = 0;
  const normalizeUsers = list => list
    .filter((u) => u && typeof u.name === 'string')
    .map((u) => {
      const state = { ...freshState(u.name), ...u };
      if (typeof state.lastStatus !== 'number') {
        // 兼容旧状态：把 canceled/error 等非 HTTP 结果挪到 lastOutcome
        state.lastOutcome = state.lastOutcome ?? state.lastStatus;
        state.lastStatus = 0;
      }
      return state;
    });
  const backupFile = () => join(dirname(stateFile), 'kado-users.backup.json');
  const readBackup = () => {
    const file = backupFile();
    try {
      if (!existsSync(file)) return null;
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(parsed?.users)) return null;
      let savedAt = typeof parsed.savedAt === 'string' ? parsed.savedAt : null;
      if (!savedAt) {
        try { savedAt = statSync(file).mtime.toISOString(); } catch { savedAt = null; }
      }
      return {
        savedAt,
        users: normalizeUsers(parsed.users),
        cursor: Number.isInteger(parsed.cursor) && parsed.cursor >= 0 ? parsed.cursor : 0,
      };
    } catch (error) {
      ctx.logger.warn('kado-safety: backup file unreadable: %s', error);
      return null;
    }
  };
  const backupInfo = () => {
    const backup = readBackup();
    return { exists: backup !== null, savedAt: backup?.savedAt ?? null, users: backup?.users.length ?? 0 };
  };
  const loadState = () => {
    pool = [];
    cursor = 0;
    try {
      if (existsSync(stateFile)) {
        const parsed = JSON.parse(readFileSync(stateFile, 'utf8'));
        if (Array.isArray(parsed?.users)) pool = normalizeUsers(parsed.users);
        if (Number.isInteger(parsed?.cursor) && parsed.cursor >= 0) cursor = parsed.cursor;
      }
    } catch (error) {
      ctx.logger.warn('kado-safety: state file unreadable, regenerating: %s', error);
      pool = [];
    }
  };
  loadState();
  const saveState = () => {
    try {
      mkdirSync(dirname(stateFile), { recursive: true });
      writeFileSync(stateFile, `${JSON.stringify({ users: pool, cursor }, null, 2)}\n`, 'utf8');
    } catch (error) {
      ctx.logger.warn('kado-safety: state write failed: %s', error);
    }
  };

  /** 设置页修改 logFile 后切换状态文件并重新加载。 */
  const refreshStatePath = () => {
    const next = currentLogFile();
    if (next === logFile) return;
    saveState();
    logFile = next;
    stateFile = join(dirname(logFile), 'kado-users.json');
    loadState();
    ctx.logger.info('kado-safety: logFile changed; switched log/state to %s', logFile);
  };
  ctx.on?.('loader/volatile-update', (paths) => {
    if (Array.isArray(paths) && paths.some((p) => p[0] === 'logFile')) refreshStatePath();
  });

  /** 请求前检查数量，不足就随机补齐。 */
  const ensurePool = () => {
    let added = false;
    const count = currentCount();
    while (pool.length < count) {
      pool.push(freshState(randomUser()));
      added = true;
    }
    if (added) saveState();
  };

  /** 429 且未到重置时间的用户跳过。 */
  const isSkipped = (u, now) => {
    if (u.lastStatus !== 429) return false;
    const resetAt = u.last429ResetAt || (u.last429At ? utcDayStart(u.last429At) + DAY_MS : 0);
    return resetAt > now || now - u.last429At < COOLDOWN_MS;
  };
  /** 汇总当日（UTC）日志中每个用户消耗的 totalTokens，用于设置页估算展示。 */
  const todayTokenTotals = (now) => {
    const totals = new Map();
    const dayStart = utcDayStart(now);
    try {
      if (!existsSync(logFile)) return totals;
      const raw = readFileSync(logFile, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        if (!line.trim()) continue;
        let entry;
        try { entry = JSON.parse(line); } catch { continue; }
        if (typeof entry?.user !== 'string') continue;
        const time = Date.parse(entry.time);
        if (!Number.isFinite(time) || time < dayStart) continue;
        const input = Number(entry.inputTokens) || 0;
        const output = Number(entry.outputTokens) || 0;
        const total = Number.isFinite(Number(entry.totalTokens)) && entry.totalTokens !== undefined && entry.totalTokens !== null
          ? Number(entry.totalTokens)
          : input + output;
        if (!Number.isFinite(total) || total <= 0) continue;
        totals.set(entry.user, (totals.get(entry.user) || 0) + total);
      }
    } catch (error) {
      ctx.logger.warn('kado-safety: token log unreadable: %s', error);
    }
    return totals;
  };
  const stateSnapshot = () => {
    const now = Date.now();
    const count = currentCount();
    const tokenTotals = todayTokenTotals(now);
    return {
      updatedAt: new Date(now).toISOString(),
      config: {
        hosts: currentHosts(),
        count,
        maxAttempts: configuredMaxAttempts(),
        effectiveMaxAttempts: currentMaxAttempts(),
        field: currentField(),
        logFile,
        stateFile,
      },
      cursor,
      backup: backupInfo(),
      users: pool.map((u, index) => ({
        name: u.name,
        active: index < count,
        lastStatus: u.lastStatus,
        lastOutcome: u.lastOutcome,
        last429At: u.last429At,
        last429ResetAt: u.last429ResetAt,
        skipUntil: u.lastStatus === 429
          ? (u.last429ResetAt || (u.last429At ? utcDayStart(u.last429At) + DAY_MS : 0))
          : 0,
        consecutive429: u.consecutive429,
        requests: u.requests,
        lastUsedAt: u.lastUsedAt,
        todayTokens: tokenTotals.get(u.name) || 0,
        skipped: isSkipped(u, now),
      })),
    };
  };
  const stateResource = async (request, peer) => {
    if (peer?.principal?.kind !== 'owner') {
      return new Response(JSON.stringify({ error: 'owner access required' }), {
        status: 403,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
    return new Response(JSON.stringify(stateSnapshot()), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    });
  };
  const clearUserState = () => {
    pool = pool.map((u) => freshState(u.name));
    cursor = pool.length ? cursor % pool.length : 0;
    saveState();
    return stateSnapshot();
  };
  const writeBackup = () => {
    const file = backupFile();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ savedAt: new Date().toISOString(), users: pool, cursor }, null, 2)}\n`, 'utf8');
  };
  const resetRecords = () => {
    writeBackup();
    pool = [];
    cursor = 0;
    saveState();
    return stateSnapshot();
  };
  const restoreRecords = () => {
    const backup = readBackup();
    if (!backup) {
      const error = new Error('backup not found');
      error.statusCode = 404;
      throw error;
    }
    pool = backup.users;
    cursor = backup.users.length ? backup.cursor % backup.users.length : 0;
    saveState();
    return stateSnapshot();
  };
  const sendJson = (res, status, payload) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(JSON.stringify(payload));
  };
  const mutationHandler = action => async (req, res, peer) => {
    if (peer?.principal?.kind !== 'owner') {
      sendJson(res, 403, { error: 'owner access required' });
      return;
    }
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }
    const essence = String(req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
    if (essence !== 'application/json') {
      sendJson(res, 415, { error: 'content-type must be application/json' });
      return;
    }
    try {
      sendJson(res, 200, action());
    } catch (error) {
      ctx.logger.warn('kado-safety: state action failed: %s', error);
      const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
      sendJson(res, status, { error: error?.message || String(error) });
    }
  };
  const registerStateRoute = (webCtx) => {
    webCtx.effect?.(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/kado-safety/users',
      auth: 'required',
      resource: stateResource,
    }), 'kado-safety: state endpoint');
    webCtx.effect?.(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/kado-safety/users/clear-state',
      auth: 'required',
      handler: mutationHandler(clearUserState),
    }), 'kado-safety: clear state endpoint');
    webCtx.effect?.(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/kado-safety/users/reset',
      auth: 'required',
      handler: mutationHandler(resetRecords),
    }), 'kado-safety: reset records endpoint');
    webCtx.effect?.(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/kado-safety/users/restore',
      auth: 'required',
      handler: mutationHandler(restoreRecords),
    }), 'kado-safety: restore backup endpoint');
  };

  /** 轮流使用前 n 个；跳过跳过中的用户；全员跳过时返回 exhausted 标记并回退轮询位。
   * advance=false 时游标停留在选中用户上（failure 模式：失败时才由 advanceCursor 前移）。 */
  const pickUser = ({ advance = true } = {}) => {
    ensurePool();
    const active = pool.slice(0, currentCount());
    const now = Date.now();
    for (let i = 0; i < active.length; i += 1) {
      const idx = (cursor + i) % active.length;
      const u = active[idx];
      if (isSkipped(u, now)) continue;
      cursor = advance ? (idx + 1) % active.length : idx;
      return { user: u, exhausted: false };
    }
    const u = active[cursor % active.length];
    cursor = advance ? (cursor + 1) % active.length : cursor % active.length;
    return { user: u, exhausted: true };
  };

  /** failure 模式下把游标从失败用户处前移一位（request 模式选取时已前移，无需处理）。
   * 游标已不在失败用户上（例如并发请求已切换）时不重复前移，避免跳过无关用户。 */
  const advanceCursor = (user, rotateMode) => {
    if (rotateMode !== 'failure') return;
    ensurePool();
    const active = pool.slice(0, currentCount());
    if (!active.length) return;
    const failedIdx = active.indexOf(user);
    if (failedIdx < 0 || cursor !== failedIdx) return;
    cursor = (failedIdx + 1) % active.length;
  };

  /** 首个用户：request 模式选取即前移；failure 模式停留当前游标。 */
  const pickInitial = rotateMode => (rotateMode === 'request' ? pickUser() : pickUser({ advance: false }));

  /** 失败后的重试选取：failure 模式游标已由 advanceCursor 前移，选取不再前移。 */
  const pickForRetry = rotateMode => (rotateMode === 'request' ? pickUser() : pickUser({ advance: false }));

  /** 把结果记到用户名后面；429 立即落盘，其余结果由请求收尾统一落盘。lastStatus 只存 HTTP 数字，非 HTTP 结果记入 lastOutcome。 */
  const markUser = (user, status, { outcome = null, resetAt = 0 } = {}) => {
    const now = Date.now();
    if (typeof status === 'number') user.lastStatus = status;
    user.lastOutcome = outcome;
    user.lastUsedAt = new Date(now).toISOString();
    user.requests += 1;
    if (status === 429) {
      user.last429At = now;
      user.last429ResetAt = resetAt > now ? resetAt : nextUtcMidnight(now);
      user.consecutive429 += 1;
      saveState();
    } else {
      user.consecutive429 = 0;
    }
  };

  const isKado = (url) => {
    let host;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = String(url).toLowerCase();
    }
    return currentHosts().some((h) => host === h || host.endsWith(`.${h}`));
  };

  /** 响应体被重新编码后，去掉不再匹配的长度与编码相关头。 */
  const sanitizeHeaders = (headers) => {
    const copy = new Headers(headers);
    for (const name of ['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive']) {
      copy.delete(name);
    }
    return copy;
  };

  const record = (entry) => {
    try {
      mkdirSync(dirname(logFile), { recursive: true });
      appendFileSync(logFile, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (error) {
      ctx.logger.warn('kado-safety: log write failed: %s', error);
    }
  };

  const pickUsage = (obj) => {
    if (!obj || typeof obj !== 'object') return null;
    const usage = obj.usage && typeof obj.usage === 'object' ? obj.usage : obj;
    const inputTokens = usage.inputTokens ?? usage.prompt_tokens;
    const outputTokens = usage.outputTokens ?? usage.completion_tokens;
    const totalTokens = usage.totalTokens ?? usage.total_tokens;
    if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) return null;
    return { inputTokens, outputTokens, totalTokens };
  };

  /** 生成错误说明前缀；reason 说明为什么停止重试。 */
  const buildSummary = (attempts, { reason = null, resetAt = 0 } = {}) => {
    const parts = attempts.map((a) => `${a.user} → ${a.status}${a.code ? ` (${a.code})` : ''}`);
    let summary = `[kado-safety] 本次请求经插件转发，共尝试 ${attempts.length} 次：${parts.join('；')}`;
    if (reason === 'all_skipped') summary += `。用户池 ${currentCount()} 个用户当日均已 429（配额耗尽）`;
    else if (reason === 'max_attempts') summary += `。已达最大尝试次数（maxAttempts=${currentMaxAttempts()}）`;
    else if (reason === 'non_retryable') summary += '。该状态码不可重试（仅 429/408/5xx 与网络异常会换用户重试）';
    else if (reason === 'aborted') summary += '。请求已被调用方取消，停止重试';
    if (resetAt) summary += `；相关 429 重置时间 ${new Date(resetAt).toISOString()}`;
    if (reason === 'all_skipped') summary += '，已提前结束重试';
    return summary;
  };

  /** 在最终 HTTP 错误体原文前附加插件运行说明（保持 JSON 错误结构）。 */
  const annotateError = (text, attempts, opts = {}) => {
    const { contentType = '' } = opts;
    const summary = `${buildSummary(attempts, opts)}。上游原文：`;
    const jsonFallback = () => JSON.stringify({ error: { message: `${summary}${text}`, type: 'upstream_error' } });
    try {
      const obj = JSON.parse(text);
      const target = obj?.error && typeof obj.error === 'object' ? obj.error : null;
      if (target && typeof target.message === 'string') {
        target.message = `${summary}${target.message}`;
        return JSON.stringify(obj);
      }
      if (typeof obj?.error === 'string') {
        obj.error = `${summary}${obj.error}`;
        return JSON.stringify(obj);
      }
      if (obj && typeof obj === 'object' && typeof obj.message === 'string') {
        obj.message = `${summary}${obj.message}`;
        return JSON.stringify(obj);
      }
      if (obj && typeof obj === 'object' && typeof obj.detail === 'string') {
        obj.detail = `${summary}${obj.detail}`;
        return JSON.stringify(obj);
      }
    } catch { /* 空体或非 JSON 原文走兜底 */ }
    if (/json/i.test(contentType)) return jsonFallback();
    return `${summary}${text}`;
  };

  /** 网络等异常抛错时，在异常原文前附加插件运行说明。 */
  const annotateThrown = (error, attempts, opts = {}) => {
    const original = String(error?.message ?? error);
    const message = `${buildSummary(attempts, opts)}。上游异常：${original}`;
    if (error && typeof error === 'object') {
      try {
        error.message = message;
        return error;
      } catch { /* message 只读时新建错误保留原 name/cause */ }
      const wrapped = new Error(message, { cause: error });
      if (error.name) wrapped.name = error.name;
      return wrapped;
    }
    return new Error(message);
  };

  const original = globalThis.fetch;
  if (typeof original !== 'function') {
    ctx.logger.warn('kado-safety: global fetch is unavailable; plugin inactive');
    return;
  }

  async function wrapped(input, init) {
    const url = typeof input === 'string' ? input
      : input instanceof URL ? input.href
        : (input && input.url) || '';
    if (!isKado(url)) return original(input, init);

    // 解析请求体一次，之后每次尝试只换用户重序列化
    let baseObj = null;
    let baseInit = init;
    if (init && typeof init.body === 'string') {
      try {
        const obj = JSON.parse(init.body);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) baseObj = obj;
      } catch { /* 非 JSON 请求体原样转发 */ }
    } else if (input && typeof input.clone === 'function' && init === undefined) {
      try {
        const text = await input.clone().text();
        const obj = JSON.parse(text);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          baseObj = obj;
          baseInit = { method: input.method, headers: input.headers, signal: input.signal };
        }
      } catch { /* 原样转发 */ }
    }

    const startedAt = Date.now();
    const time = new Date(startedAt).toISOString();
    const model = baseObj?.model;
    const field = currentField();
    const maxAttempts = currentMaxAttempts();
    const rotateMode = currentRotateMode();
    const makeInit = (user) => (baseObj
      ? { ...baseInit, body: JSON.stringify({ ...baseObj, [field]: user.name }) }
      : baseInit);

    const attempts = [];
    let user = pickInitial(rotateMode).user;
    let callInit = makeInit(user);
    let attemptNo = 0;

    for (;;) {
      attemptNo += 1;
      let resp;
      try {
        resp = await original(input, callInit);
      } catch (error) {
        // 网络异常：记日志后换用户重试；调用方主动取消时不再重试
        const aborted = error?.name === 'AbortError' || baseInit?.signal?.aborted === true;
        const status = aborted ? 'aborted' : 'error';
        markUser(user, null, { outcome: status });
        attempts.push({ user: user.name, status });
        record({ time, model, user: user.name, attempt: attemptNo, status, durationMs: Date.now() - startedAt, error: String(error?.message ?? error) });
        if (aborted) {
          saveState();
          throw annotateThrown(error, attempts, { reason: 'aborted' });
        }
        advanceCursor(user, rotateMode);
        if (attemptNo >= maxAttempts) {
          saveState();
          throw annotateThrown(error, attempts, { reason: 'max_attempts' });
        }
        user = pickForRetry(rotateMode).user;
        callInit = makeInit(user);
        continue;
      }

      if (resp.status >= 400) {
        // 错误状态：记日志；仅 429/408/5xx 换用户重试，其余 4xx 直接返回
        const text = await resp.text().catch(() => '');
        const info = parseErrorInfo(text);
        const resetAt = resp.status === 429 ? parseResetAt(text, info.message, resp.headers) : 0;
        markUser(user, resp.status, { resetAt });
        attempts.push({ user: user.name, status: resp.status, code: info.code, resetAt });
        record({
          time,
          model,
          user: user.name,
          attempt: attemptNo,
          status: resp.status,
          durationMs: Date.now() - startedAt,
          ...(info.code ? { errorCode: info.code } : {}),
          error: text.slice(0, ERROR_BODY_MAX),
        });
        const retryable = resp.status === 429 || resp.status === 408 || resp.status >= 500;
        if (retryable) advanceCursor(user, rotateMode);
        let reason;
        if (!retryable) {
          reason = 'non_retryable';
        } else if (attemptNo >= maxAttempts) {
          reason = 'max_attempts';
        } else {
          const next = pickForRetry(rotateMode);
          if (next.exhausted && resp.status === 429) {
            reason = 'all_skipped';
          } else {
            user = next.user;
            callInit = makeInit(user);
            continue;
          }
        }
        const reset = Math.max(0, ...attempts.map((a) => a.resetAt || 0));
        const body = annotateError(text, attempts, {
          reason,
          resetAt: reset,
          contentType: resp.headers.get('content-type') || '',
        });
        saveState();
        return new Response(body, { status: resp.status, statusText: resp.statusText, headers: sanitizeHeaders(resp.headers) });
      }

      // 成功：观测响应并记日志
      const finish = (extra) => {
        const status = extra.status ?? resp.status;
        const outcome = typeof extra.status === 'string' ? extra.status : null;
        markUser(user, resp.status, { outcome });
        saveState();
        record({
          time,
          model,
          user: user.name,
          attempt: attemptNo,
          status,
          durationMs: Date.now() - startedAt,
          ...extra,
        });
      };
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();

      if (resp.body && contentType.includes('text/event-stream')) {
        // SSE：透传字节流，同时逐行解析 data: 提取 usage/model，流结束时写日志
        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let streamUsage = null;
        let streamModel = null;
        let logged = false;
        const parseLine = (raw) => {
          const line = raw.trim();
          if (!line.startsWith('data:')) return;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') return;
          try {
            const obj = JSON.parse(data);
            if (obj && typeof obj.model === 'string') streamModel = obj.model;
            const usage = pickUsage(obj);
            if (usage) streamUsage = usage;
          } catch { /* 忽略半行/非 JSON */ }
        };
        const finishOnce = (extra) => {
          if (logged) return;
          logged = true;
          finish({
            inputTokens: streamUsage?.inputTokens,
            outputTokens: streamUsage?.outputTokens,
            totalTokens: streamUsage?.totalTokens,
            model: streamModel ?? model,
            ...extra,
          });
        };
        const stream = new ReadableStream({
          async pull(controller) {
            let chunk;
            try {
              chunk = await reader.read();
            } catch (error) {
              finishOnce({ status: 'error', error: String(error?.message ?? error) });
              controller.error(error);
              return;
            }
            if (chunk.done) {
              buffer += decoder.decode();
              if (buffer.trim()) parseLine(buffer);
              buffer = '';
              finishOnce({});
              controller.close();
              return;
            }
            controller.enqueue(chunk.value);
            buffer += decoder.decode(chunk.value, { stream: true });
            let index;
            while ((index = buffer.indexOf('\n')) >= 0) {
              parseLine(buffer.slice(0, index));
              buffer = buffer.slice(index + 1);
            }
          },
          cancel(reason) {
            finishOnce({ status: 'canceled', error: String(reason ?? 'stream canceled') });
            return reader.cancel(reason).catch(() => {});
          },
        });
        return new Response(stream, {
          status: resp.status,
          statusText: resp.statusText,
          headers: sanitizeHeaders(resp.headers),
        });
      }

      if (resp.body) {
        // 非流式：克隆读取解析 usage 后写日志，原响应照常返回
        try {
          const text = await resp.clone().text();
          let usage = null;
          let bodyModel;
          try {
            const obj = JSON.parse(text);
            usage = pickUsage(obj);
            if (obj && typeof obj.model === 'string') bodyModel = obj.model;
          } catch { /* ignore */ }
          finish({
            inputTokens: usage?.inputTokens,
            outputTokens: usage?.outputTokens,
            totalTokens: usage?.totalTokens,
            model: bodyModel ?? model,
          });
        } catch {
          finish({ model });
        }
        return resp;
      }

      finish({ model });
      return resp;
    }
  }

  globalThis.fetch = wrapped;
  ensurePool();
  ctx.logger.info('kado-safety: active; hosts=%s count=%d maxAttempts=%d field=%s log=%s state=%s',
    currentHosts().join(','), currentCount(), currentMaxAttempts(), currentField(), logFile, stateFile);

  ctx.effect(() => () => {
    if (globalThis.fetch === wrapped) globalThis.fetch = original;
  }, 'kado-safety: restore global fetch');

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], registerStateRoute);
  } else if (ctx.webServer?.register) {
    registerStateRoute(ctx);
  }
}
