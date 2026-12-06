/**
 * 七牛云 AI 大模型推理适配器（2026-12-06 校准）：
 * base https://api.qnaigc.com/v1（OpenAI 兼容 /models + /chat/completions）。
 * 免费口径：官方限时免费活动款 qiniu/conatus-free（2026-10-24 ~ 2026-12-31 23:59），
 * 认证用户每日 1 亿 token（充值后最高 10 亿），仅消耗活动额度，
 * 额度/并发不足返回 429 free_campaign_global_limit（全平台共享池波动），
 * **不扣账户余额、不动资源包**（官方活动页口径）→ 无扣费风险，符合 FR-06。
 * 实测：流式 TTFT 221~354ms；429 为间歇性拥堵（20s 间隔重试 3/4 成功），引擎快速切换可兜住。
 * 不收：z-ai/glm-4.5-air-free（2026-06-25 已下架）、moonshotai/kimi-k3-free（2026-10-27 已下架）、
 * nvidia/nemotron-3-ultra-550b-a55b0-free（持续 502 upstream_error）。
 * 注意：/models 不校验鉴权且含已下架/付费款，仅作交集过滤用。
 * 台账：官方每日 1 亿（个人口径）→ 本地保守估算 10M tokens/日，daily 00:00 刷新，活动到期 2026-12-31。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const qiniuAdapter: ProviderAdapter = {
  type: 'qiniu',
  displayName: '七牛云 AI 推理',
  defaultBaseUrl: 'https://api.qnaigc.com/v1',
  defaults: {
    rpmLimit: 6,           // 活动全局限流波动大，保守值
    tpmLimit: 50_000,
    cooldownMs: 30_000,    // 429 属拥堵非耗尽，短冷却快速回归
    firstByteTimeoutMs: 30_000,
    freeOnlyMode: true,
  },
  // 官方活动口径认证用户每日 1 亿 token → 本地保守估算 10M/日；活动到期后 isExpired 置耗尽
  quotaDefaults: {
    remainingTokens: 10_000_000,
    grantedTokens: 10_000_000,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: '2026-12-31',
    safetyMarginTokens: 4096,
    source: 'local_estimate',
  },
  // 仅收实测 200 的活动免费款；-free 后缀款两已下架一 502，均不收（目录会过期，接入前必实测）
  staticFreeModels: [
    { modelCode: 'qiniu/conatus-free', alias: 'conatus-free-qn', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'qiniu' });
  },
};
