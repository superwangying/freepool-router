/**
 * 阶跃星辰 StepFun 适配器（2026-12-04 双 Key 校准）：
 * base https://api.stepfun.com/v1（OpenAI 兼容 /models + /chat/completions），39 款在架。
 * 试用口径：新人 15 天免费额度（用户口径「15 天免费至 8.8」），**按款计费、部分款已耗尽**：
 * step-3.5/3.7-flash、step-5/5-preview、step-router-v1、dr-search-api、step-1o 系、
 * step-audio-2/r1.x/2.5-chat 全 402 quota_exceeded 不收；
 * step-gui / stepaudio-3-chat 200 但文本输出为空（音频/结构化模态，非文本 chat）不收。
 * 仅收文本可用款：step-audio-2-mini（TTFT 0.47-0.61s）/ stepaudio-3-chat-preview（TTFT 0.61-1.13s），
 * 双 key 交叉验证均 200。免费口径未确认 → freeOnlyMode + remaining=null 本地计数，402 红线兜底（FR-06）。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const stepfunAdapter: ProviderAdapter = {
  type: 'stepfun',
  displayName: '阶跃星辰 StepFun',
  defaultBaseUrl: 'https://api.stepfun.com/v1',
  defaults: {
    rpmLimit: 10,          // 试用额度口径未公布，保守值
    tpmLimit: 30_000,
    cooldownMs: 30_000,
    firstByteTimeoutMs: 15_000, // 实测 TTFT 0.47-1.13s
    freeOnlyMode: true,
  },
  // 试用总额度未知 → remaining=null 本地计数（不限额语义），402 quota_exceeded 触发源停用红线
  quotaDefaults: {
    remainingTokens: null,
    grantedTokens: 0,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 0,
    source: 'local_estimate',
  },
  // 2026-12-04 双 key 实测：仅 2 款文本可用且未耗尽；402 款与空文本款一律不收
  staticFreeModels: [
    { modelCode: 'step-audio-2-mini', alias: 'step-audio-2-mini-st', tier: 'T2' },
    { modelCode: 'stepaudio-3-chat-preview', alias: 'stepaudio-3-chat-st', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'stepfun' });
  },
};
