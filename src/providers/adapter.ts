/**
 * Provider 适配层公共契约（防腐层：隔离各家协议与免费口径差异）
 */
import type { ProviderType, Tier, ChatRequest, QuotaEntry } from '../types.js';

export interface StaticFreeModel {
  modelCode: string;
  alias: string;
  tier: Tier;
}

export interface ProviderDefaults {
  rpmLimit: number;
  tpmLimit: number;
  cooldownMs: number;
  firstByteTimeoutMs: number;
  freeOnlyMode: boolean;
}

export interface ProviderAdapter {
  type: ProviderType;
  displayName: string;
  defaultBaseUrl: string;
  defaults: ProviderDefaults;
  /** 平台免费口径初值（PRD §2 政策事实底账） */
  quotaDefaults: Omit<QuotaEntry, 'providerId' | 'lastCalibratedAt'>;
  /** 平台静态免费模型清单（无清单接口或接口不可达时的兜底口径） */
  staticFreeModels: StaticFreeModel[];
  /** 连通性验证：密钥无效 → 明确错误不落库（FR-01 异常） */
  validateKey(baseUrl: string, apiKey: string): Promise<{ ok: boolean; error?: string }>;
  /**
   * 尝试拉取账号可用模型清单；平台无清单接口返回 null（以静态口径初始化）。
   * 平台接口不可达抛错 → 源标记 pending_calibration（FR-01 异常）。
   */
  fetchModels(baseUrl: string, apiKey: string): Promise<string[] | null>;
  /** 转发聊天请求（OpenAI 兼容），返回原始 fetch Response（含流式 body） */
  chat(params: {
    baseUrl: string;
    apiKey: string;
    modelCode: string;
    body: ChatRequest;
    signal?: AbortSignal;
  }): Promise<Response>;
}

/** OpenAI 兼容 chat/completions 通用转发 */
export async function openaiChat(params: {
  baseUrl: string;
  apiKey: string;
  modelCode: string;
  body: ChatRequest;
  signal?: AbortSignal;
  providerLabel: string;
  /** 平台特有附加头（如 OpenRouter 的 HTTP-Referer / X-Title） */
  extraHeaders?: Record<string, string>;
}): Promise<Response> {
  const url = params.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
        ...(params.extraHeaders ?? {}),
      },
      body: JSON.stringify({ ...params.body, model: params.modelCode }),
      signal: params.signal,
    });
  } catch (err) {
    // 连接失败统一转连接错误（FR-04 触发条件①）
    const e = new Error(`[${params.providerLabel}] connect error: ${(err as Error).message}`);
    e.name = 'ConnectError';
    throw e;
  }
  return resp;
}

/** OpenAI 兼容 /models 通用拉取；404/不支持 → null */
export async function tryFetchModelList(baseUrl: string, apiKey: string): Promise<string[] | null> {
  try {
    const resp = await fetch(baseUrl.replace(/\/+$/, '') + '/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { data?: Array<{ id: string }> };
    if (!Array.isArray(data.data)) return null;
    return data.data.map((m) => m.id);
  } catch {
    return null;
  }
}

/** OpenAI 兼容密钥校验：轻量请求探测（models 列表或 1-token chat） */
export async function validateOpenAIKey(
  baseUrl: string,
  apiKey: string,
  probeModel?: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const list = await tryFetchModelList(baseUrl, apiKey);
    if (list) return { ok: true };
  } catch { /* 继续用 chat 探测 */ }
  if (!probeModel) {
    // 无探测模型时仅校验格式
    return apiKey.trim().length > 0
      ? { ok: true }
      : { ok: false, error: 'API Key 为空' };
  }
  try {
    const resp = await fetch(baseUrl.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: probeModel,
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 1,
        stream: false,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (resp.status === 401 || resp.status === 403) {
      return { ok: false, error: `密钥无效（HTTP ${resp.status}）` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `平台接口不可达：${(err as Error).message}` };
  }
}
