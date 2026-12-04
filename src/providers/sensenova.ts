/**
 * 商汤日日新 Token Plan 适配器（2026-12-03 真实 Key 校准）：
 * base https://token.sensenova.cn/v1（OpenAI 兼容 Token Plan 专用端点；旧 compatible-mode 端点已弃用），
 * /models 6 款。口径：每 5 小时 1500 次 → 台账折算 daily 7200 次 × 4K = 28.8M tokens。
 * 甄别实录：deepseek 的确切 ID 是 deepseek-flash（deepseek-v4.1-flash 403 permission_denied）；
 * sensenova-u1.6-lite 持续 400 "engine is not available temporarily"（code 9）不收；
 * glm-5.3 / deepseek-flash 共享池 429（EndpointRPM/TPMExceeded）波动常态 → 快速切换兜底。
 * 实测 TTFT：6.8-flash-lite 2.4s / kimi-k3 3.0s / 6.8-flash 5.2s。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const sensenovaAdapter: ProviderAdapter = {
  type: 'sensenova',
  displayName: '商汤日日新 Token Plan',
  defaultBaseUrl: 'https://token.sensenova.cn/v1',
  defaults: {
    rpmLimit: 30,          // 平台端点级 RPM 限流（共享池），保守值
    tpmLimit: 50_000,
    cooldownMs: 15_000,
    firstByteTimeoutMs: 20_000,
    freeOnlyMode: true,
  },
  // 每 5 小时 1500 次 → 折算 daily 7200 次 × 4K = 28.8M tokens，每日 00:00 刷新不累计
  quotaDefaults: {
    remainingTokens: 28_800_000,
    grantedTokens: 28_800_000,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 4096,
    source: 'local_estimate',
  },
  // 2026-12-03 /models 6 款实测甄别：u1.6-lite 持续 400 不收，429 波动款照常收录
  staticFreeModels: [
    { modelCode: 'sensenova-6.8-flash-lite', alias: 'sensenova-6.8-flash-lite-sn', tier: 'T2' },
    { modelCode: 'kimi-k3', alias: 'kimi-k3-sn', tier: 'T2' },
    { modelCode: 'sensenova-6.8-flash', alias: 'sensenova-6.8-flash-sn', tier: 'T2' },
    { modelCode: 'deepseek-flash', alias: 'deepseek-flash-sn', tier: 'T2' },
    { modelCode: 'glm-5.3', alias: 'glm-5.3-sn', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'sensenova' });
  },
};
