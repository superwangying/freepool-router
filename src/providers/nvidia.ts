/**
 * NVIDIA NIM 适配器（2026-12-02 真实 Key 校准）：
 * base https://integrate.api.nvidia.com/v1（OpenAI 兼容），/models 30 款（含 embed/guard/clip 等非 chat 款）。
 * 仅收录 chat 款（排除 embed/rerank/safety-guard/clip/riva-translate/video-detector）。
 * 实测 TTFT：nemotron-lightning 1.6s / minimax-m3.1-flash 2.96s / glm-5.3-flash 12.1s（波动大）。
 * 免费口径未公布（trial key 按量记）→ 本地计数 + 402 红线兜底。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const nvidiaAdapter: ProviderAdapter = {
  type: 'nvidia',
  displayName: 'NVIDIA NIM',
  defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
  defaults: {
    rpmLimit: 40,          // NIM trial 未公布限速，保守值
    tpmLimit: 50_000,
    cooldownMs: 15_000,
    firstByteTimeoutMs: 30_000, // 实测 glm-5.3-flash TTFT 达 12s
    freeOnlyMode: true,
  },
  // 无平台口径接口 → 本地计数；计费类 4xx 触发 FR-06③ 自动停用
  quotaDefaults: {
    remainingTokens: null,
    grantedTokens: 0,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 0,
    source: 'local_estimate',
  },
  // 2026-12-02 /models 实测在架 chat 款（用户口径的 minimax 已更新为 m3.1-flash）
  staticFreeModels: [
    { modelCode: 'minimaxai/minimax-m3.1-flash', alias: 'minimax-m3.1-flash-nv', tier: 'T2' },
    { modelCode: 'nvidia/nemotron-3.5-lightning-30b-a3b', alias: 'nemotron-lightning-nv', tier: 'T2' },
    { modelCode: 'z-ai/glm-5.3-flash', alias: 'glm-5.3-flash-nv', tier: 'T2' },
    { modelCode: 'google/gemma-3-12b-it', alias: 'gemma-3-12b-nv', tier: 'T2' },
    { modelCode: 'moonshotai/kimi-k3.1-pro', alias: 'kimi-k3.1-pro-nv', tier: 'T2' },
    { modelCode: 'stepfun-ai/step-5-preview', alias: 'step-5-preview-nv', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'nvidia' });
  },
};
