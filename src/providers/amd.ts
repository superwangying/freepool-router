/**
 * AMD Radeon 开发者适配器（2026-12-02 真实 Key 校准）：
 * base https://developer.amd.com.cn/radeon/api/v1（OpenAI 兼容），/models 15 款。
 * 仅 chat/completions 款收录；Clef/d3/d3-flash 是 /v1/systemone 专用模型（400 提示）不进聊天路由。
 * usage 返回 cost>0 → 开发者计划按量计费（赠送额度类），免费口径未确认 → 本地计数 + 402 红线兜底。
 * 实测 TTFT（非流式总耗时）：Qwen3.8-Flash-Next 0.95s / DeepSeek-V4.1-Flash 1.0s / Qwen3.8-27B 1.9s
 * / Hy4-flash 2.9s / GLM-5.3-Flash 5.3s；MiMo-V2.6-Flash 50s、Gemma-4-31B-IT 58s、DeepSeek-V4-Flash 123s
 * —— 慢款不收录（对冲 2s 阈值下无实用价值，还占链位）。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const amdAdapter: ProviderAdapter = {
  type: 'amd',
  displayName: 'AMD Radeon 开发者',
  defaultBaseUrl: 'https://developer.amd.com.cn/radeon/api/v1',
  defaults: {
    rpmLimit: 60,          // 平台未公布限速口径，保守值待实测校准
    tpmLimit: 30_000,
    cooldownMs: 10_000,
    firstByteTimeoutMs: 30_000,  // GLM-5.3-Flash reasoning 款波动，留余量
    freeOnlyMode: true,
  },
  // 开发者计划赠送额度，无平台查询接口 → 本地计数；计费类 4xx 触发 FR-06③ 自动停用
  quotaDefaults: {
    remainingTokens: null,
    grantedTokens: 0,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 0,
    source: 'local_estimate',
  },
  // 2026-12-02 /models 15 款实测甄别：仅收快 chat 款（TTFT<6s）
  staticFreeModels: [
    { modelCode: 'Qwen3.8-Flash-Next', alias: 'qwen3.8-flash-next-amd', tier: 'T2' },
    { modelCode: 'DeepSeek-V4.1-Flash', alias: 'deepseek-v4.1-flash-amd', tier: 'T2' },
    { modelCode: 'Qwen3.8-27B', alias: 'qwen3.8-27b-amd', tier: 'T2' },
    { modelCode: 'Hy4-flash', alias: 'hy4-flash-amd', tier: 'T2' },
    { modelCode: 'GLM-5.3-Flash', alias: 'glm-5.3-flash-amd', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'amd' });
  },
};
