/**
 * OpenCode Zen 适配器（2026-12-04 新 Key 校准）：
 * base https://opencode.ai/zen/v1（OpenAI 兼容 /models + /chat/completions）。
 * 免费口径：官方价目表标注 Free 的限时免费款（stealth/收集反馈类），API 走账号级免费额度，
 * 耗尽返回 429 FreeUsageLimitError（retry-after 对齐每日 UTC 00:00 重置 = 北京 08:00）。
 * 实测：/models 200（108 款）；9 款 Free chat 在架（429 免费额度耗尽，待重置后补实测 200）；
 * jev-1.13-free / muse-ember-1.0 403 RegionError 地区封锁不收；付费款 402 balance empty 不收（FR-06）。
 * 台账：免费额度数额未公布 → 本地估算 100K tokens/日，daily 08:00（UTC 00:00）刷新。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const opencodeAdapter: ProviderAdapter = {
  type: 'opencode',
  displayName: 'OpenCode Zen',
  defaultBaseUrl: 'https://opencode.ai/zen/v1',
  defaults: {
    rpmLimit: 10,          // 免费额度数额未公布，保守值
    tpmLimit: 20_000,
    cooldownMs: 60_000,    // FreeUsageLimit 耗尽后重试无意义，冷却放宽
    firstByteTimeoutMs: 30_000, // TTFT 未实测（额度耗尽），先用保守值
    freeOnlyMode: true,
  },
  // 账号级免费额度（数额未公布）→ 本地保守估算 100K tokens/日，每日 08:00（UTC 00:00）刷新
  quotaDefaults: {
    remainingTokens: 100_000,
    grantedTokens: 100_000,
    refreshCadence: 'daily',
    dailyRefreshTime: '08:00',
    expiresAt: null,
    safetyMarginTokens: 4096,
    source: 'local_estimate',
  },
  // 2026-12-04 /models 在架 + 官方价目表标注 Free 的 chat 款（big-pickle 无 -free 后缀但官方 Free）
  // jev-1.13-free / muse-ember-1.0 地区封锁（403）不收；限时免费款存在随时下架风险，目录会过期
  staticFreeModels: [
    { modelCode: 'big-pickle', alias: 'big-pickle-zen', tier: 'T2' },
    { modelCode: 'deepseek-v4.1-flash-free', alias: 'deepseek-v4.1-flash-zen', tier: 'T2' },
    { modelCode: 'mimo-v2.6-flash-free', alias: 'mimo-v2.6-flash-zen', tier: 'T2' },
    { modelCode: 'nemotron-3.5-lightning-free', alias: 'nemotron-lightning-zen', tier: 'T2' },
    { modelCode: 'nemotron-3.5-super-vl-free', alias: 'nemotron-supervl-zen', tier: 'T2' },
    { modelCode: 'hy4-flash-free', alias: 'hy4-flash-zen', tier: 'T2' },
    { modelCode: 'iceman-free', alias: 'iceman-zen', tier: 'T2' },
    { modelCode: 'flint-40b-free', alias: 'flint-40b-zen', tier: 'T2' },
    { modelCode: 'seaglass-alpha-free', alias: 'seaglass-alpha-zen', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    // /models 可达即有效（免费额度耗尽不影响密钥有效性）
    return validateOpenAIKey(baseUrl, apiKey);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'opencode' });
  },
};
