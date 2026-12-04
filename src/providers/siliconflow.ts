/**
 * 硅基流动 SiliconFlow 适配器（2026-12-02 真实 Key 校准）：
 * base https://api.siliconflow.cn/v1（OpenAI 兼容），/models 93 款（chat 60 款）。
 * 价目表（cloud-rd.siliconflow.cn/pricing）确认免费 chat 款：GLM-Z1-9B-0414 / Hunyuan-MT-7B
 * / Xing4.0-29B / Xing4.1-Preview（后者慢 30s 不收）；旧免费款 glm-4-9b-chat、
 * DeepSeek-R1-Distill-Qwen-7B 已下架，GLM-4-9B-0414 已转收费。
 * Qwen3-8B / Qwen2.5-7B-Instruct 实测 200 但不在价目表、余额接口已废弃（410）无法差额验证
 * —— 按历史免费口径收录，若控制台账单出现扣费立即下架。
 * 实测 TTFT：Qwen2.5-7B 1.6s / Hunyuan-MT-7B 2.3s / Qwen3-8B 8.6s / GLM-Z1-9B 8.2s。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat, tryFetchModelList, validateOpenAIKey } from './adapter.js';

export const siliconflowAdapter: ProviderAdapter = {
  type: 'siliconflow',
  displayName: '硅基流动 SiliconFlow',
  defaultBaseUrl: 'https://api.siliconflow.cn/v1',
  defaults: {
    rpmLimit: 1000,
    tpmLimit: 50_000,
    cooldownMs: 10_000,
    firstByteTimeoutMs: 20_000,
    freeOnlyMode: true,
  },
  // 永久免费款：额度不限（remaining=null），但 TPM 已知限速
  quotaDefaults: {
    remainingTokens: null,
    grantedTokens: 0,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 0,
    source: 'platform',
  },
  staticFreeModels: [
    { modelCode: 'Qwen/Qwen3-8B', alias: 'qwen3-8b-sf', tier: 'T2' },
    { modelCode: 'Qwen/Qwen2.5-7B-Instruct', alias: 'qwen2.5-7b-sf', tier: 'T2' },
    { modelCode: 'THUDM/GLM-Z1-9B-0414', alias: 'glm-z1-9b-sf', tier: 'T2' },
    { modelCode: 'tencent/Hunyuan-MT-7B', alias: 'hunyuan-mt-7b-sf', tier: 'T2' },
    { modelCode: 'XingChenAGI/Xing4.0-29B', alias: 'xing4.0-29b-sf', tier: 'T2' },
  ],
  async validateKey(baseUrl, apiKey) {
    return validateOpenAIKey(baseUrl, apiKey, this.staticFreeModels[0].modelCode);
  },
  async fetchModels(baseUrl, apiKey) {
    return tryFetchModelList(baseUrl, apiKey);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'siliconflow' });
  },
};
