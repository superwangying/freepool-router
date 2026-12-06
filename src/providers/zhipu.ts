/**
 * 智谱 BigModel 适配器（2026-12-06 新 Key 实测校准）：
 * base https://open.bigmodel.cn/api/paas/v4（OpenAI 兼容）。
 * 免费口径：flash 系列免费款（glm-4.7-flash / glm-4.5-flash / glm-4-flash 实测 200，
 * 流式 TTFT 360~387ms）；glm-4.6v-flash 1305 容量限流（免费类，波动常态，引擎快速切换兜底）。
 * **glm-5.3-flash / glm-5.3-flashx 已转付费**（429 code 1113 余额不足；PRD 旧假设"限时五折/夜间免费"已失效）→ 从目录移除（FR-06）。
 * ⚠️ /models 只返回 13 款付费新系列（glm-4.5~5.4），不含免费 flash 款 → 平台清单求交会滤光免费款，fetchModels 返回 null 走静态目录。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, validateOpenAIKey } from './adapter.js';

export const zhipuAdapter: ProviderAdapter = {
  type: 'zhipu',
  displayName: '智谱 BigModel',
  defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
  defaults: {
    rpmLimit: 60,
    tpmLimit: 100_000,
    cooldownMs: 20_000,
    firstByteTimeoutMs: 15_000,
    freeOnlyMode: true,
  },
  // flash 系列免费款（官方免费，无 token 台账概念，remaining=null 不限）
  quotaDefaults: {
    remainingTokens: null,
    grantedTokens: 0,
    refreshCadence: 'activity',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 0,
    source: 'local_estimate',
  },
  // 2026-12-06 实测 200 的免费款（glm-5.3 系列已转付费 1113 不收；glm-4.6v-flash 1305 波动保留）
  staticFreeModels: [
    { modelCode: 'glm-4.7-flash', alias: 'glm-4.7-flash', tier: 'T2' },
    { modelCode: 'glm-4.5-flash', alias: 'glm-4.5-flash', tier: 'T2' },
    { modelCode: 'glm-4-flash', alias: 'glm-4-flash', tier: 'T2' },
    { modelCode: 'glm-4.6v-flash', alias: 'glm-4.6v-flash', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, 'glm-4.7-flash');
  },
  // /models 只含付费新系列、不含免费 flash 款 → 返回 null 走静态目录（避免交集滤光免费款）
  async fetchModels() {
    return null;
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'zhipu' });
  },
};
