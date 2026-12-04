/**
 * 快速替补执行器（FR-04）+ P1 对冲式并发替补（freelm hedged failover）：
 * 顺序替补触发条件（任一）：连接失败 / HTTP 429 / 5xx / 首字节超时 / 流式响应中断且未产出内容。
 * 触发后立即按替补链发下一名（不等同源重试）；源进入冷却态（按平台限速参数）；
 * 指数退避仅在"无替补可用"时对唯一源使用；全链耗尽返回聚合错误与"已尝试链"。
 *
 * P1 对冲语义（仅流式 + 链长>1）：主选超过对冲阈值仍未出首字节 → 并发发射下一名候选赛跑，
 * 先成功者胜；败者在未产出内容前被 abort —— 不记失败样本、不进冷却（避免误伤健康度）。
 * 流式接管语义：对冲判定只发生在首字节之前，未产出内容才允许换源。
 */
import type { Store } from '../store/db.js';
import type { ChatRequest, FailoverReason, RouteChainEntry, RouterEvent } from '../types.js';
import { getAdapter } from '../providers/registry.js';
import { recordSample } from '../health/ewma.js';
import { recordUsage } from '../ledger/quota.js';
import { isBillingError } from '../guard/billing.js';
import { decryptSecret } from '../secret/crypto.js';

const MAX_SINGLE_SOURCE_RETRIES = 3;
const BACKOFF_BASE_MS = 500;

export interface RouteSuccessResult {
  ok: true;
  outcome: 'primary_success' | 'failover_success';
  providerId: string;
  providerName: string;
  alias: string;
  modelCode: string;
  /** 可直接转发给客户端的响应（流式 body 已处理首字节计时并透传） */
  response: Response;
  /** 非流式时为解析后的 JSON（供提取 usage）；流式时为 null */
  json: Record<string, unknown> | null;
  ttftMs: number;
  totalMs: number;
  switches: number;
}

export interface RouteFailResult {
  ok: false;
  outcome: 'chain_exhausted';
  tried: Array<{ providerId: string; modelCode: string; reason: FailoverReason; detail: string }>;
  totalMs: number;
}

type AttemptResult =
  | { kind: 'success'; response: Response; ttftMs: number; json: Record<string, unknown> | null; firstChunk: Uint8Array | null; reader: ReadableStreamDefaultReader<Uint8Array> | null }
  | { kind: 'fail'; reason: FailoverReason; detail: string };

function fail(reason: FailoverReason, detail: string): AttemptResult {
  return { kind: 'fail', reason, detail };
}

/** 首字节读取竞速：超时 → first_byte_timeout（FR-04 触发条件③）；外部取消 → hedge_cancel（P1 对冲败者） */
async function readFirstChunk(
  body: ReadableStream<Uint8Array>,
  controller: AbortController,
  timeoutMs: number,
): Promise<{ chunk: Uint8Array; reader: ReadableStreamDefaultReader<Uint8Array> } | { error: 'timeout' | 'interrupted' | 'hedge_cancel' }> {
  const reader = body.getReader();
  try {
    const result = await Promise.race([
      reader.read(),
      new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), timeoutMs)),
    ]);
    if (result === 'timeout') {
      reader.cancel().catch(() => {});
      controller.abort();
      return { error: 'timeout' };
    }
    if (result.done) {
      return { error: 'interrupted' }; // 连流都没产出就结束
    }
    return { chunk: result.value, reader };
  } catch {
    if (controller.signal.reason === 'hedge_cancel') return { error: 'hedge_cancel' };
    return { error: 'interrupted' };
  }
}

/** 首块已到手后，把剩余 body 透传成新流（客户端无感接管） */
function passthroughStream(
  firstChunk: Uint8Array,
  reader: ReadableStreamDefaultReader<Uint8Array>,
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(firstChunk);
      const pump = (): void => {
        reader.read().then(({ done, value }) => {
          if (done) { ctrl.close(); return; }
          ctrl.enqueue(value);
          pump();
        }).catch((err) => ctrl.error(err));
      };
      pump();
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
}

/** Key 池覆写：指定本次调用使用的 Key（null keyId = 主 Key） */
interface KeyOverride {
  keyEnc: string;
  keyId: string | null;
}

/** 单次对单源的尝试（含首字节超时与流中断判定）；externalController 供对冲败者主动取消；keyOverride 供 Key 池轮换 */
async function attemptOnce(
  store: Store,
  dataDir: string,
  entry: RouteChainEntry,
  body: ChatRequest,
  externalController?: AbortController,
  keyOverride?: KeyOverride,
): Promise<AttemptResult> {
  const provider = store.getProvider(entry.providerId);
  if (!provider) return fail('connect_error', '源不存在');
  const adapter = getAdapter(provider.type);
  const apiKey = await decryptSecret(keyOverride?.keyEnc ?? provider.apiKeyEnc, dataDir);
  const controller = externalController ?? new AbortController();
  // 首字节超时覆盖"等待响应头"阶段（FR-04 触发条件③）
  const headerTimer = setTimeout(() => controller.abort('first_byte_timeout'), provider.firstByteTimeoutMs);
  const started = Date.now();

  let resp: Response;
  try {
    resp = await adapter.chat({
      baseUrl: provider.baseUrl,
      apiKey,
      modelCode: entry.modelCode,
      body,
      signal: controller.signal,
    });
    clearTimeout(headerTimer); // 响应头已到；首块阶段由 readFirstChunk 自行竞速
  } catch (err) {
    clearTimeout(headerTimer);
    if (controller.signal.reason === 'hedge_cancel') {
      return fail('hedge_cancel', '对冲替补赛跑中主动取消（未产出内容）');
    }
    if (controller.signal.aborted && controller.signal.reason === 'first_byte_timeout') {
      return fail('first_byte_timeout', `首字节超时（响应头未到）> ${provider.firstByteTimeoutMs}ms`);
    }
    return fail('connect_error', (err as Error).message);
  }

  if (!resp.ok) {
    let text = '';
    try { text = (await resp.text()).slice(0, 2000); } catch { /* ignore */ }
    controller.abort();
    if (resp.status === 429) {
      // P1 Key 池：限速是 Key 级事件 → 该 Key 冷却（源级是否冷却由轮换结果决定）
      if (keyOverride?.keyId) {
        store.updateProviderKeyState(keyOverride.keyId, 'cooling', 'HTTP 429 限速', Date.now() + provider.cooldownMs);
        insertEvent(store, {
          ts: Date.now(), kind: 'state_change', providerId: provider.id,
          fromProvider: null, toProvider: null, reasonCode: 'http_429',
          switchMs: null, detail: 'Key 限速（HTTP 429），该 Key 冷却',
        });
      }
      return fail('http_429', `HTTP 429: ${text.slice(0, 200)}`);
    }
    if (resp.status >= 500) return fail('http_5xx', `HTTP ${resp.status}: ${text.slice(0, 200)}`);
    if (isBillingError(resp.status, text)) {
      // FR-06③：计费类错误视为源配置异常 → 转停用待人工确认
      store.updateProviderState(provider.id, 'disabled', `计费类错误 HTTP ${resp.status}，疑似免费额度外调用`);
      store.insertEvent({
        ts: Date.now(), kind: 'state_change', providerId: provider.id,
        fromProvider: provider.id, toProvider: null, reasonCode: 'billing_error_4xx',
        switchMs: null, detail: `计费类错误 HTTP ${resp.status}：${text.slice(0, 200)}`,
      });
      return fail('billing_error_4xx', `HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
    if (resp.status === 401 || resp.status === 403) {
      // P1 Key 池：鉴权失败 → 该 Key 停用（无效 Key 不再参与轮换；billing 判定已优先排除欠费类）
      if (keyOverride?.keyId) {
        store.updateProviderKeyState(keyOverride.keyId, 'disabled', `HTTP ${resp.status} 密钥无效`);
        insertEvent(store, {
          ts: Date.now(), kind: 'state_change', providerId: provider.id,
          fromProvider: null, toProvider: null, reasonCode: 'http_auth',
          switchMs: null, detail: `Key 鉴权失败（HTTP ${resp.status}），该 Key 停用`,
        });
      }
      return fail('http_auth', `HTTP ${resp.status}: ${text.slice(0, 200)}`);
    }
    return fail('http_4xx', `HTTP ${resp.status}: ${text.slice(0, 200)}`);
  }

  const wantsStream = body.stream === true;
  if (!wantsStream) {
    // 非流式：循环读完整 body（首块受首字节超时约束；总长可能分多帧到达，只读两块会截断）
    const first = await readFirstChunk(resp.body!, controller, provider.firstByteTimeoutMs);
    if ('error' in first) {
      if (first.error === 'hedge_cancel') return fail('hedge_cancel', '对冲替补赛跑中主动取消（未产出内容）');
      return first.error === 'timeout'
        ? fail('first_byte_timeout', `首字节超时 > ${provider.firstByteTimeoutMs}ms`)
        : fail('stream_interrupted', '响应体中断且未产出内容');
    }
    const chunks: Uint8Array[] = [first.chunk];
    for (;;) {
      const next = await first.reader.read().catch(() => null);
      if (next === null) return fail('stream_interrupted', '响应体中断');
      if (next.done) break;
      chunks.push(next.value);
    }
    const totalLen = chunks.reduce((n, c) => n + c.length, 0);
    const full = new Uint8Array(totalLen);
    let off = 0;
    for (const c of chunks) { full.set(c, off); off += c.length; }
    const ttft = Date.now() - started;
    try {
      const json = JSON.parse(new TextDecoder().decode(full)) as Record<string, unknown>;
      return { kind: 'success', response: new Response(JSON.stringify(json), { status: resp.status, headers: { 'Content-Type': 'application/json' } }), ttftMs: ttft, json, firstChunk: null, reader: null };
    } catch {
      return fail('stream_interrupted', '响应体非合法 JSON');
    }
  }

  // 流式：读首块计时，之后透传
  const first = await readFirstChunk(resp.body!, controller, provider.firstByteTimeoutMs);
  if ('error' in first) {
    if (first.error === 'hedge_cancel') return fail('hedge_cancel', '对冲替补赛跑中主动取消（未产出内容）');
    return first.error === 'timeout'
      ? fail('first_byte_timeout', `流式首字节超时 > ${provider.firstByteTimeoutMs}ms`)
      : fail('stream_interrupted', '流式响应中断且未产出内容');
  }
  const ttft = Date.now() - started;
  const stream = passthroughStream(first.chunk, first.reader);
  const headers = new Headers(resp.headers);
  headers.delete('content-length');
  return {
    kind: 'success',
    response: new Response(stream, { status: resp.status, headers }),
    ttftMs: ttft,
    json: null,
    firstChunk: first.chunk,
    reader: first.reader,
  };
}

/** 判定是否瞬态可重试（退避仅在唯一源时使用） */
function isTransient(reason: FailoverReason): boolean {
  return reason === 'connect_error' || reason === 'http_429' || reason === 'http_5xx' || reason === 'first_byte_timeout';
}

/**
 * P1 Key 池轮换（gpt-load 借鉴）：429/鉴权失败时优先在同源内轮换下一个 Key 重试，
 * 全池 Key 不可用才把失败上抛给源级替补逻辑。无 Key 池记录的源回退主 Key（行为不变）。
 */
async function attemptWithKeys(
  store: Store,
  dataDir: string,
  entry: RouteChainEntry,
  body: ChatRequest,
  externalController?: AbortController,
): Promise<AttemptResult> {
  const provider = store.getProvider(entry.providerId);
  if (!provider) return fail('connect_error', '源不存在');
  const poolSize = store.countActiveKeys(provider.id); // 0 = 无 Key 池，主 Key 单发
  let rotations = 0;
  for (;;) {
    const key = poolSize > 0 ? store.pickProviderKey(provider.id) : null;
    const keyOverride: KeyOverride | undefined = key ? { keyEnc: key.keyEnc, keyId: key.id } : undefined;
    const r = await attemptOnce(store, dataDir, entry, body, externalController, keyOverride);
    if (r.kind !== 'fail') return r;
    const keyScoped = key !== null && (r.reason === 'http_429' || r.reason === 'http_auth');
    if (!keyScoped || rotations >= poolSize - 1) return r; // 无 Key 可换 → 源级处理
    rotations += 1; // Key 级状态已在 attemptOnce 内落库，换下一个 Key 重试同源
  }
}

function insertEvent(store: Store, e: RouterEvent): void {
  store.insertEvent(e);
}

/** executeRoute 选项 */
export interface ExecuteRouteOptions {
  /** 对冲阈值 ms：主选超过该时长未出首字节 → 并发下一名赛跑；0 = 关闭对冲（纯顺序替补） */
  hedgeMs?: number;
}

/** 对冲默认阈值：主选 2s 未出首字节即与下一名候选赛跑 */
export const DEFAULT_HEDGE_MS = 2000;

/**
 * 沿选中链执行请求（FR-04 主流程 + P1 对冲式并发替补）。
 * 返回成功（含可转发响应）或全链耗尽聚合结果。
 */
export async function executeRoute(
  store: Store,
  dataDir: string,
  chain: RouteChainEntry[],
  body: ChatRequest,
  opts: ExecuteRouteOptions = {},
): Promise<RouteSuccessResult | RouteFailResult> {
  const hedgeMs = opts.hedgeMs ?? DEFAULT_HEDGE_MS;
  // 对冲仅对流式 + 多候选链启用：对冲判定只发生在首字节之前（未产出内容才允许换源）
  if (hedgeMs > 0 && chain.length > 1 && body.stream === true) {
    return executeHedged(store, dataDir, chain, body, hedgeMs);
  }
  return executeSequential(store, dataDir, chain, body);
}

/** 顺序替补（FR-04 原路径）：非流式 / 单源 / 对冲关闭时使用 */
async function executeSequential(
  store: Store,
  dataDir: string,
  chain: RouteChainEntry[],
  body: ChatRequest,
): Promise<RouteSuccessResult | RouteFailResult> {
  const startedAll = Date.now();
  const tried: RouteFailResult['tried'] = [];
  let switches = 0;

  for (let i = 0; i < chain.length; i++) {
    const entry = chain[i];
    const provider = store.getProvider(entry.providerId);
    if (!provider) continue;
    const singleSource = chain.length === 1;

    let retries = 0;
    for (;;) {
      const attemptStart = Date.now();
      const r = await attemptWithKeys(store, dataDir, entry, body);

      if (r.kind === 'success') {
        recordSample(store, entry.providerId, r.ttftMs, true);
        // usage 精确回记由 HTTP 层在响应结束后统一处理（含流式估算）
        return {
          ok: true,
          outcome: switches === 0 ? 'primary_success' : 'failover_success',
          providerId: entry.providerId,
          providerName: provider.name,
          alias: entry.alias,
          modelCode: entry.modelCode,
          response: r.response,
          json: r.json,
          ttftMs: r.ttftMs,
          totalMs: Date.now() - startedAll,
          switches,
        };
      }

      // 失败：回写样本（ttft 未知记 null）
      recordSample(store, entry.providerId, null, false);
      tried.push({ providerId: entry.providerId, modelCode: entry.modelCode, reason: r.reason, detail: r.detail });

      // 源进入冷却态（FR-04③，按平台限速参数）——计费类异常已转停用，不再冷却
      if (r.reason !== 'billing_error_4xx') {
        const coolingUntil = Date.now() + provider.cooldownMs;
        store.updateProviderState(entry.providerId, 'cooling', `切换触发：${r.reason}`, coolingUntil);
        insertEvent(store, {
          ts: Date.now(), kind: 'switch', providerId: entry.providerId,
          fromProvider: entry.providerId,
          toProvider: chain[i + 1]?.providerId ?? null,
          reasonCode: r.reason,
          switchMs: Date.now() - attemptStart,
          detail: r.detail,
        });
      } else {
        insertEvent(store, {
          ts: Date.now(), kind: 'switch', providerId: entry.providerId,
          fromProvider: entry.providerId,
          toProvider: chain[i + 1]?.providerId ?? null,
          reasonCode: r.reason,
          switchMs: Date.now() - attemptStart,
          detail: r.detail,
        });
      }

      // 唯一源 + 瞬态 → 指数退避重试（FR-04④ / Portkey 实践）
      if (singleSource && isTransient(r.reason) && retries < MAX_SINGLE_SOURCE_RETRIES - 1) {
        const delay = BACKOFF_BASE_MS * 2 ** retries;
        retries += 1;
        await new Promise((resolve) => setTimeout(resolve, delay));
        // 恢复冷却态再试
        store.updateProviderState(entry.providerId, 'available', '唯一源退避重试');
        continue;
      }
      break; // 切换下一名
    }
    switches += 1;
  }

  return {
    ok: false,
    outcome: 'chain_exhausted',
    tried,
    totalMs: Date.now() - startedAll,
  };
}

/** 对冲候选槽位 */
interface HedgeSlot {
  idx: number;
  entry: RouteChainEntry;
  controller: AbortController;
  started: number;
  promise: Promise<{ idx: number; r: AttemptResult }>;
}

/**
 * P1 对冲式并发替补：主选超过对冲阈值未出首字节 → 并发发射下一名候选赛跑（并发上限 2），
 * 先成功者胜；败者在未产出内容前被 abort —— 不记失败样本、不进冷却（避免误伤健康度）。
 */
async function executeHedged(
  store: Store,
  dataDir: string,
  chain: RouteChainEntry[],
  body: ChatRequest,
  hedgeMs: number,
): Promise<RouteSuccessResult | RouteFailResult> {
  const startedAll = Date.now();
  const tried: RouteFailResult['tried'] = [];
  const active = new Map<number, HedgeSlot>();
  let launched = 0; // 已发射的候选数
  let frontTimer: ReturnType<typeof setTimeout> | null = null;
  // 结算队列 + 通知：对冲候选可能在主循环等待期间被发射，必须能被即时观察到（不能用一次性 race）
  const settled: Array<{ idx: number; r: AttemptResult }> = [];
  let notify: (() => void) | null = null;

  const armHedge = (): void => {
    if (frontTimer) { clearTimeout(frontTimer); frontTimer = null; }
    if (active.size === 0 || launched >= chain.length) return;
    frontTimer = setTimeout(() => {
      frontTimer = null;
      // 队首仍未出首字节 → 发射下一名候选并发赛跑（最多 2 路并发）
      if (active.size > 0 && launched < chain.length) launch(launched);
    }, hedgeMs);
  };

  const launch = (i: number): void => {
    const controller = new AbortController();
    const started = Date.now();
    const promise = attemptWithKeys(store, dataDir, chain[i], body, controller)
      .then((r) => { settled.push({ idx: i, r }); if (notify) { const n = notify; notify = null; n(); } return { idx: i, r }; })
      .catch((err) => {
        const r = fail('connect_error', (err as Error).message);
        settled.push({ idx: i, r });
        if (notify) { const n = notify; notify = null; n(); }
        return { idx: i, r };
      });
    active.set(i, { idx: i, entry: chain[i], controller, started, promise });
    launched = Math.max(launched, i + 1);
    if (Math.min(...active.keys()) === i) armHedge(); // 仅队首武装对冲计时器
  };

  launch(0);

  while (active.size > 0) {
    if (settled.length === 0) {
      await new Promise<void>((resolve) => { notify = resolve; });
      continue;
    }
    const { idx: doneIdx, r } = settled.shift()!;
    const slot = active.get(doneIdx);
    if (!slot) continue; // 已被清理的败者结算，跳过
    const wasFront = doneIdx === Math.min(...active.keys());
    active.delete(doneIdx);

    if (r.kind === 'success') {
      if (frontTimer) { clearTimeout(frontTimer); frontTimer = null; }
      // 对冲语义：先出首字节者胜；败者取消 —— 不记失败样本、不冷却
      for (const s of active.values()) s.controller.abort('hedge_cancel');
      active.clear();
      recordSample(store, slot.entry.providerId, r.ttftMs, true);
      if (slot.idx > 0) {
        insertEvent(store, {
          ts: Date.now(), kind: 'switch', providerId: slot.entry.providerId,
          fromProvider: chain[0]?.providerId ?? null,
          toProvider: slot.entry.providerId,
          reasonCode: null,
          switchMs: r.ttftMs,
          detail: `对冲替补胜出（第 ${slot.idx + 1} 候选）：先出首字节者胜，TTFT ${r.ttftMs}ms，主选取消`,
        });
      }
      const winner = store.getProvider(slot.entry.providerId);
      // usage 精确回记由 HTTP 层在响应结束后统一处理（含流式估算）
      return {
        ok: true,
        outcome: slot.idx > 0 ? 'failover_success' : 'primary_success',
        providerId: slot.entry.providerId,
        providerName: winner?.name ?? slot.entry.providerId,
        alias: slot.entry.alias,
        modelCode: slot.entry.modelCode,
        response: r.response,
        json: r.json,
        ttftMs: r.ttftMs,
        totalMs: Date.now() - startedAll,
        switches: slot.idx,
      };
    }

    if (r.reason === 'hedge_cancel') continue; // 防御：被取消的候选不记任何账

    // 真实失败：回写样本 + 冷却 + 事件（与顺序路径语义一致）
    const provider = store.getProvider(slot.entry.providerId);
    if (provider) {
      recordSample(store, provider.id, null, false);
      tried.push({ providerId: provider.id, modelCode: slot.entry.modelCode, reason: r.reason, detail: r.detail });
      if (r.reason !== 'billing_error_4xx') {
        // 计费类异常已在 attemptOnce 内转停用，不再冷却
        store.updateProviderState(provider.id, 'cooling', `切换触发：${r.reason}`, Date.now() + provider.cooldownMs);
      }
      insertEvent(store, {
        ts: Date.now(), kind: 'switch', providerId: provider.id,
        fromProvider: provider.id,
        toProvider: launched < chain.length ? chain[launched].providerId : null,
        reasonCode: r.reason,
        switchMs: Date.now() - slot.started,
        detail: r.detail,
      });
    }

    // 下一步：队首真失败 → 立即顺序替补；对冲候选失败 → 重新武装对冲计时器
    if (launched < chain.length) {
      if (wasFront) launch(launched);
      else armHedge();
    }
  }

  return {
    ok: false,
    outcome: 'chain_exhausted',
    tried,
    totalMs: Date.now() - startedAll,
  };
}

/** 从响应 JSON 提取 usage；无 usage 字段时返回 null（HTTP 层用文本长度估算） */
export function extractUsage(json: Record<string, unknown> | null): { promptTokens: number; completionTokens: number } | null {
  if (!json) return null;
  const usage = json.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
  if (!usage || typeof usage.prompt_tokens !== 'number') return null;
  return {
    promptTokens: usage.prompt_tokens ?? 0,
    completionTokens: usage.completion_tokens ?? 0,
  };
}

/** 流式场景的粗略 token 估算（chars/4，宁多勿少以保守扣减台账） */
export function estimateUsageFromText(text: string): { promptTokens: number; completionTokens: number } {
  return {
    promptTokens: Math.ceil((text.length || 1) / 3),
    completionTokens: Math.ceil(text.length / 4),
  };
}

/** 成功后回记台账（FR-05①：本地按请求回记 token 消耗） */
export function settleUsage(
  store: Store,
  providerId: string,
  usage: { promptTokens: number; completionTokens: number } | null,
  fallbackText: string,
): void {
  const u = usage ?? estimateUsageFromText(fallbackText);
  recordUsage(store, providerId, u.promptTokens + u.completionTokens);
}
