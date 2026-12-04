/**
 * 智谱 BigModel 适配器（PRD §2：GLM-4.7-Flash 全免费；GLM-5.3-Flash 限时五折/夜间免费；
 * model code 含 glm-5.3-flashx —— T1 主选）
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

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
  // 永久免费款无 token 台账概念（remaining=null 不限），活动款以本地估算
  quotaDefaults: {
    remainingTokens: null,
    grantedTokens: 0,
    refreshCadence: 'activity',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 0,
    source: 'local_estimate',
  },
  staticFreeModels: [
    { modelCode: 'glm-5.3-flashx', alias: 'glm-5.3-flashx', tier: 'T1' },
    { modelCode: 'glm-5.3-flash', alias: 'glm-5.3-flash', tier: 'T1' },
    { modelCode: 'glm-4.7-flash', alias: 'glm-4.7-flash', tier: 'T2' },
    { modelCode: 'glm-4.6v-flash', alias: 'glm-4.6v-flash', tier: 'T2' },
    { modelCode: 'glm-4-flash', alias: 'glm-4-flash', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, 'glm-4.7-flash');
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'zhipu' });
  },
};
