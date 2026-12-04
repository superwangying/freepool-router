/**
 * 阿里云百炼适配器（PRD §2：70+ 模型新人额度合计 7000 万+ tokens、单款约 100 万、90 天有效；
 * <span class="bad">免费额度用完后默认自动转按量付费</span> → freeOnlyMode 强制 true，FR-06 红线）
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

function daysFromNow(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}

export const bailianAdapter: ProviderAdapter = {
  type: 'bailian',
  displayName: '阿里云百炼',
  defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  defaults: {
    rpmLimit: 60,
    tpmLimit: 100_000,
    cooldownMs: 30_000,
    firstByteTimeoutMs: 15_000,
    freeOnlyMode: true, // FR-06②：默认仅免费模式，本地台账强制拦截
  },
  quotaDefaults: {
    remainingTokens: 1_000_000,
    grantedTokens: 1_000_000,
    refreshCadence: 'none', // 新人包一次性，90 天有效期
    dailyRefreshTime: '00:00',
    expiresAt: daysFromNow(90),
    safetyMarginTokens: 4096,
    source: 'local_estimate',
  },
  staticFreeModels: [
    { modelCode: 'qwen-plus', alias: 'qwen-plus', tier: 'T1' },
    { modelCode: 'qwen-max', alias: 'qwen-max', tier: 'T1' },
    { modelCode: 'qwen-turbo', alias: 'qwen-turbo', tier: 'T2' },
    { modelCode: 'qwen3-8b', alias: 'qwen3-8b', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'bailian' });
  },
};
