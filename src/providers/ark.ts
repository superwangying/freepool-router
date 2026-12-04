/**
 * 火山方舟适配器（PRD §2：新户 50 万 tokens + 协作奖励每日滚动 30 天有效包；限速按平台默认）
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, validateOpenAIKey } from './adapter.js';
import type { ProviderType } from '../types.js';

export const arkAdapter: ProviderAdapter = {
  type: 'ark',
  displayName: '火山方舟',
  defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  defaults: {
    rpmLimit: 60,
    tpmLimit: 100_000,
    cooldownMs: 30_000,
    firstByteTimeoutMs: 15_000,
    freeOnlyMode: true,
  },
  // 方舟：免费额度主账号共享、按模型分别计算；协作奖励次日发放、30 天有效
  quotaDefaults: {
    remainingTokens: 500_000,
    grantedTokens: 500_000,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 4096,
    source: 'local_estimate',
  },
  staticFreeModels: [
    { modelCode: 'doubao-seed-1-6-250615', alias: 'doubao-seed-1.6', tier: 'T1' },
    { modelCode: 'doubao-1-5-pro-32k-250115', alias: 'doubao-pro-32k', tier: 'T1' },
    { modelCode: 'doubao-1-5-lite-32k-250115', alias: 'doubao-lite-32k', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  // 方舟模型以接入点/模型名配置，无公开清单接口
  async fetchModels() {
    return null;
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'ark' });
  },
};

export const adapterType: ProviderType = 'ark';
