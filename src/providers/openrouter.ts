/**
 * OpenRouter 海外兜底源适配器（PRD P1）：
 * 免费模型池 25+ 款全免费，免费用户每天 50 次请求上限、每日刷新不累计。
 * 定位：海外兜底源，T2 排替补链末端；台账以"50 次 × 4K tokens 保守折算"为本地估算口径。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const openrouterAdapter: ProviderAdapter = {
  type: 'openrouter',
  displayName: 'OpenRouter 海外兜底',
  defaultBaseUrl: 'https://openrouter.ai/api/v1',
  defaults: {
    rpmLimit: 20,          // 免费档约 20 req/min
    tpmLimit: 30_000,
    cooldownMs: 30_000,
    firstByteTimeoutMs: 20_000,
    freeOnlyMode: true,
  },
  // 每日 50 次免费请求 → 本地 token 台账保守折算：50 × 4K = 200K tokens/日，每日 00:00 刷新不累计
  quotaDefaults: {
    remainingTokens: 200_000,
    grantedTokens: 200_000,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 4096,
    source: 'local_estimate',
  },
  // 2026-12-02 真实 Key 校准：当前平台 :free 在架清单（旧款 deepseek-chat-v3-0324/llama-3.3/qwen-2.5-72b 已下线）
  // 实测：ernie-5.5-flash / nemotron-lightning 200 OK（TTFT 1.4-1.8s，cost=0）；gemma-4 免费容量波动偶发 429
  staticFreeModels: [
    { modelCode: 'baidu/ernie-5.5-flash-preview:free', alias: 'ernie-5.5-flash-or', tier: 'T2' },
    { modelCode: 'nvidia/nemotron-3.5-lightning:free', alias: 'nemotron-lightning-or', tier: 'T2' },
    { modelCode: 'google/gemma-4-31b-it:free', alias: 'gemma-4-31b-or', tier: 'T2' },
    { modelCode: 'nvidia/nemotron-3.5-super-vl:free', alias: 'nemotron-supervl-or', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({
      ...params,
      providerLabel: 'openrouter',
      extraHeaders: {
        'HTTP-Referer': 'https://localhost.freepool.local', // OpenRouter 推荐的来源标注（可选）
        'X-Title': 'FreePool Router',
      },
    });
  },
};
