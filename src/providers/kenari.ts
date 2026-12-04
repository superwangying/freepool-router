/**
 * Kenari 海外免费池适配器（2026-12-02 真实 Key 校准）：
 * base https://kenari.id/v1（OpenAI 兼容），仅 :free 后缀模型真正免费；
 * 非 :free 款按账户余额（Rp）计费，402 insufficient balance → FR-06 计费类错误转停用。
 * 实测：glm-4-7-flash:free 200 OK 但 TTFT ~43s（极慢，对冲/超时策略目标场景）→ 首字节超时放宽到 60s，排链尾。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const kenariAdapter: ProviderAdapter = {
  type: 'kenari',
  displayName: 'Kenari 免费池',
  defaultBaseUrl: 'https://kenari.id/v1',
  defaults: {
    rpmLimit: 20,          // 平台未公布限速口径，保守值待实测校准
    tpmLimit: 30_000,
    cooldownMs: 30_000,
    firstByteTimeoutMs: 60_000, // 实测 :free 款 TTFT 可达 43s
    freeOnlyMode: true,
  },
  // :free 款不扣费、无平台口径接口 → 本地计数（remaining=null 永久免费模式，同硅基流动）
  quotaDefaults: {
    remainingTokens: null,
    grantedTokens: 0,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 0,
    source: 'local_estimate',
  },
  // 只收录 :free 后缀款（2026-12-02 /models 实测清单）；付费款（deepseek-v4-flash/pro 等）一律不进目录
  staticFreeModels: [
    { modelCode: 'glm-4-7-flash:free', alias: 'glm-4-7-flash-kn', tier: 'T2' },
    { modelCode: 'ernie-5-5-flash-preview:free', alias: 'ernie-5.5-flash-kn', tier: 'T2' },
    { modelCode: 'nemotron-3-5-lightning:free', alias: 'nemotron-lightning-kn', tier: 'T2' },
    { modelCode: 'solar-mini4:free', alias: 'solar-mini4-kn', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'kenari' });
  },
};
