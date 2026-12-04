/**
 * 魔搭 ModelScope 适配器（2026-12-03 真实 Key 校准）：
 * base https://api-inference.modelscope.cn/v1（OpenAI 兼容），/models 39 款。
 * 免费口径：API-Inference 每日 2000 次调用（每日刷新）→ 台账折算 2000 × 4K = 8M tokens daily。
 * 前置条件：账号需完成邮箱验证（modelscope.cn/my/settings/account），否则调用 403。
 * 甄别实录：/models 在架但实际不可用（"has no provider supported"）的款：DeepSeek-V4-Flash-0731、
 * DeepSeek-V4.1-Flash、Step-3.5/3.7/5-Preview、MiniMax-M3、LongCat-Flash-Lite、Nex-N2.5-mini、
 * ERNIE-4.5 系列（401 invalid_model）、Intern-S1-mini（401 token expired）——目录会过期，接入前必实测。
 * 实测 TTFT（流式）：DeepSeek-V4.1-Flash-1017 0.49s / Qwen3.8-27B 0.48s；非流式 0.4~4.3s。
 * GLM-4.7-Flash 容量波动 429（code 1305）常态 → 由快速切换机制兜底。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const modelscopeAdapter: ProviderAdapter = {
  type: 'modelscope',
  displayName: '魔搭 ModelScope',
  defaultBaseUrl: 'https://api-inference.modelscope.cn/v1',
  defaults: {
    rpmLimit: 60,          // 平台未公布 RPM 口径，按日额度自行节奏，保守值
    tpmLimit: 50_000,
    cooldownMs: 10_000,
    firstByteTimeoutMs: 20_000,
    freeOnlyMode: true,
  },
  // 每日 2000 次免费调用 → 本地 token 台账保守折算：2000 × 4K = 8M tokens/日，每日 00:00 刷新不累计
  quotaDefaults: {
    remainingTokens: 8_000_000,
    grantedTokens: 8_000_000,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 4096,
    source: 'local_estimate',
  },
  // 2026-12-03 /models 39 款实测甄别：仅收实测 200 的 chat 款
  staticFreeModels: [
    { modelCode: 'deepseek-ai/DeepSeek-V4.1-Flash-1017', alias: 'deepseek-v4.1-flash-ms', tier: 'T2' },
    { modelCode: 'Qwen/Qwen3.8-27B', alias: 'qwen3.8-27b-ms', tier: 'T2' },
    { modelCode: 'Qwen/Qwen3.8-Flash-Next', alias: 'qwen3.8-flash-next-ms', tier: 'T2' },
    { modelCode: 'Qwen/Qwen3.5-27B', alias: 'qwen3.5-27b-ms', tier: 'T2' },
    { modelCode: 'ZhipuAI/GLM-5.2', alias: 'glm-5.2-ms', tier: 'T2' },
    { modelCode: 'ZhipuAI/GLM-4.7-Flash', alias: 'glm-4.7-flash-ms', tier: 'T2' },
    { modelCode: 'opencompass/CompassJudger-1-32B-Instruct', alias: 'judger-32b-ms', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'modelscope' });
  },
};
