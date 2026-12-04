/**
 * Agnes AI 适配器（2026-12-02 真实 Key 校准）：
 * base https://apihub.agnes-ai.com/v1（OpenAI 兼容），13 款在架（chat/image/video）。
 * 仅收录 chat 款；image/video 模型不进聊天路由。免费口径未确认 → freeOnlyMode + 本地计数，
 * 若发生计费类 4xx（402 等）FR-06③ 自动转停用（零付费红线）。
 * 实测 TTFT：2.5-flash 874ms / 3.0-pro 829ms / 3.0-flash 5.1s（波动）。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const agnesAdapter: ProviderAdapter = {
  type: 'agnes',
  displayName: 'Agnes AI',
  defaultBaseUrl: 'https://apihub.agnes-ai.com/v1',
  defaults: {
    rpmLimit: 60,          // 平台未公布限速口径，保守值待实测校准
    tpmLimit: 30_000,
    cooldownMs: 10_000,
    firstByteTimeoutMs: 20_000,
    freeOnlyMode: true,
  },
  // 免费额度口径未确认（无平台查询接口）→ remaining=null 本地计数，402 触发红线保护
  quotaDefaults: {
    remainingTokens: null,
    grantedTokens: 0,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 0,
    source: 'local_estimate',
  },
  // 用户口径中的 Agnes-2.0-Flash 已下架（404 not available），按 2026-12-02 实测在架 chat 款收录
  staticFreeModels: [
    { modelCode: 'agnes-2.5-flash', alias: 'agnes-2.5-flash-ag', tier: 'T2' },
    { modelCode: 'agnes-3.0-flash', alias: 'agnes-3.0-flash-ag', tier: 'T2' },
    { modelCode: 'agnes-2.5-pro', alias: 'agnes-2.5-pro-ag', tier: 'T2' },
    { modelCode: 'agnes-3.0-pro', alias: 'agnes-3.0-pro-ag', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'agnes' });
  },
};
