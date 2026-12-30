/**
 * kado-safety — 检测发往 kado 端点的请求，自动注入轮询的 safety_identifier，
 * 并记录每次请求的时间与 token 用量。
 *
 * 用户池：config 只配数量 `count`。请求前检查池子，不足就生成随机
 * usr_xxxxxxxx 补齐；够则按数量轮流使用前 n 个。每个用户的信息（最近状态、
 * 429 时间、累计请求数等）记录在用户名后面并持久化到状态文件；请求前检查
 * 这些状态，今天（UTC 0 点起）报过 429 的用户当天直接跳过。
 *
 * 错误自动切换：响应 429、408、5xx 或网络异常时，先记日志，再换下一个用户
 * 重发，最多尝试 maxAttempts 次（默认 3，含首次）；其余 4xx（参数/鉴权错误）
 * 不重试，直接返回。
 *
 * 机制：包一层 globalThis.fetch。OpenAI SDK（pi-ai 适配器）在每次请求时构造
 * client 并取当时的全局 fetch，因此插件加载后所有发往匹配主机的请求都会经过
 * 这里：JSON 请求体被补上轮询用户，响应流被观测以提取 usage 与耗时。
 * 插件卸载时恢复原 fetch。
 *
 * @module @local/kado-safety
 */
import z from '@deepseek-ai/schemastery';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

export const Config = z.object({
  /** 匹配的主机名（精确匹配或子域匹配）。默认 api.kado.so。 */
  hosts: z.array(z.string()).default(['api.kado.so']),
  /** 虚拟用户数量。请求前检查，不足自动随机补齐，够则轮流使用前 n 个。 */
  count: z.number().step(1).min(1).default(5),
  /** 单次请求最多尝试次数（含首次）。错误时换用户重发，用尽返回最后错误响应。 */
  maxAttempts: z.number().step(1).min(1).default(3),
  /** 注入的请求体字段名。默认 safety_identifier。 */
  field: z.string().default('safety_identifier'),
  /** 请求日志（JSONL）输出路径，相对路径基于进程工作目录；用户状态文件存于同目录 kado-users.json。 */
  logFile: z.string().default('./kado-requests.log'),
});

const DEFAULT_HOSTS = ['api.kado.so'];
const DEFAULT_COUNT = 5;
const DEFAULT_MAX_ATTEMPTS = 3;
/** 最近报 429 的用户跳过冷却期（毫秒）；跨日重置前保留兜底冷却。 */
const COOLDOWN_MS = 30_000;
/** 当日 429 用户跳过的 UTC 日起点（毫秒）。 */
const utcDayStart = (now) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
/** 日志中错误体的最大长度。 */
const ERROR_BODY_MAX = 500;

const randomUser = () => `usr_${randomBytes(4).toString('hex')}`;

const freshState = (name) => ({
  name,
  lastStatus: 0,
  last429At: 0,
  consecutive429: 0,
  requests: 0,
  lastUsedAt: null,
});

export async function apply(ctx, config = {}) {
  const hosts = (config.hosts?.length ? config.hosts : DEFAULT_HOSTS)
    .map((h) => String(h).trim().toLowerCase());
  const count = config.count ?? DEFAULT_COUNT;
  const maxAttempts = config.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const field = config.field || 'safety_identifier';
  const logFile = config.logFile || './kado-requests.log';
  const stateFile = join(dirname(logFile), 'kado-users.json');

  // 加载用户池与状态（信息记录在用户名后面）
  let pool = [];
  try {
    if (existsSync(stateFile)) {
      const parsed = JSON.parse(readFileSync(stateFile, 'utf8'));
      if (Array.isArray(parsed?.users)) {
        pool = parsed.users
          .filter((u) => u && typeof u.name === 'string')
          .map((u) => ({ ...freshState(u.name), ...u }));
      }
    }
  } catch (error) {
    ctx.logger.warn('kado-safety: state file unreadable, regenerating: %s', error);
    pool = [];
  }
  const saveState = () => {
    try {
      mkdirSync(dirname(stateFile), { recursive: true });
      writeFileSync(stateFile, `${JSON.stringify({ users: pool }, null, 2)}\n`, 'utf8');
    } catch (error) {
      ctx.logger.warn('kado-safety: state write failed: %s', error);
    }
  };

  /** 请求前检查数量，不足就随机补齐。 */
  const ensurePool = () => {
    let added = false;
    while (pool.length < count) {
      pool.push(freshState(randomUser()));
      added = true;
    }
    if (added) saveState();
  };

  let cursor = 0;
  /** 轮流使用前 n 个；今天（UTC）报过 429 的跳过，最近报 429 的在冷却期内跳过。 */
  const pickUser = () => {
    ensurePool();
    const active = pool.slice(0, count);
    const now = Date.now();
    const dayStart = utcDayStart(now);
    for (let i = 0; i < active.length; i += 1) {
      const idx = (cursor + i) % active.length;
      const u = active[idx];
      if (u.lastStatus === 429 && (u.last429At >= dayStart || now - u.last429At < COOLDOWN_MS)) continue;
      cursor = (idx + 1) % active.length;
      return u;
    }
    const u = active[cursor % active.length]; // 全员跳过：仍用轮询位，避免死锁
    cursor = (cursor + 1) % active.length;
    return u;
  };

  /** 把结果记到用户名后面并持久化。 */
  const markUser = (user, status) => {
    user.lastStatus = status;
    user.lastUsedAt = new Date().toISOString();
    user.requests += 1;
    if (status === 429) {
      user.last429At = Date.now();
      user.consecutive429 += 1;
    } else {
      user.consecutive429 = 0;
    }
    saveState();
  };

  const isKado = (url) => {
    let host;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = String(url).toLowerCase();
    }
    return hosts.some((h) => host === h || host.endsWith(`.${h}`));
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
    const makeInit = (user) => (baseObj
      ? { ...baseInit, body: JSON.stringify({ ...baseObj, [field]: user.name }) }
      : baseInit);

    let user = pickUser();
    let callInit = makeInit(user);
    let attemptNo = 0;

    for (;;) {
      attemptNo += 1;
      let resp;
      try {
        resp = await original(input, callInit);
      } catch (error) {
        // 网络异常：记日志后换用户重试
        markUser(user, 'error');
        record({ time, model, user: user.name, attempt: attemptNo, status: 'error', durationMs: Date.now() - startedAt, error: String(error?.message ?? error) });
        if (attemptNo >= maxAttempts) throw error;
        user = pickUser();
        callInit = makeInit(user);
        continue;
      }

      if (resp.status >= 400) {
        // 错误状态：记日志；仅 429/408/5xx 换用户重试，其余 4xx 直接返回
        const text = await resp.text().catch(() => '');
        markUser(user, resp.status);
        record({ time, model, user: user.name, attempt: attemptNo, status: resp.status, durationMs: Date.now() - startedAt, error: text.slice(0, ERROR_BODY_MAX) });
        const retryable = resp.status === 429 || resp.status === 408 || resp.status >= 500;
        if (!retryable || attemptNo >= maxAttempts) {
          return new Response(text, { status: resp.status, statusText: resp.statusText, headers: sanitizeHeaders(resp.headers) });
        }
        user = pickUser();
        callInit = makeInit(user);
        continue;
      }

      // 成功：观测响应并记日志
      const finish = (extra) => {
        const status = extra.status ?? resp.status;
        markUser(user, status);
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
    hosts.join(','), count, maxAttempts, field, logFile, stateFile);

  ctx.effect(() => () => {
    if (globalThis.fetch === wrapped) globalThis.fetch = original;
  }, 'kado-safety: restore global fetch');
}
