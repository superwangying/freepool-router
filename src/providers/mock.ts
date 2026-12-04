/**
 * Mock 适配器：本地仿真上游（测试链）。baseUrl 指向本地 mock 服务器，
 * 通过响应头 X-Mock-Scenario 控制场景（成功/429/5xx/慢首字节/流中断/计费错误）。
 */
import type { ProviderAdapter } from './adapter.js';
import { openaiChat } from './adapter.js';

export const MOCK_FREE_MODELS = [
  { modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' as const },
  { modelCode: 'mock-t1-flash', alias: 'mock-t1-flash', tier: 'T1' as const },
  { modelCode: 'mock-t2-lite', alias: 'mock-t2-lite', tier: 'T2' as const },
];

export const mockAdapter: ProviderAdapter = {
  type: 'mock',
  displayName: 'Mock 仿真源',
  defaultBaseUrl: 'http://127.0.0.1:0', // 由测试注入实际端口
  defaults: {
    rpmLimit: 600,
    tpmLimit: 200_000,
    cooldownMs: 1_000,
    firstByteTimeoutMs: 3_000,
    freeOnlyMode: true,
  },
  quotaDefaults: {
    remainingTokens: 100_000,
    grantedTokens: 100_000,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 100,
    source: 'local_estimate',
  },
  staticFreeModels: MOCK_FREE_MODELS,
  async validateKey(_baseUrl, apiKey) {
    return apiKey.trim().length > 0 ? { ok: true } : { ok: false, error: 'Mock Key 为空' };
  },
  async fetchModels() {
    return MOCK_FREE_MODELS.map((m) => m.modelCode);
  },
  async chat(params) {
    return openaiChat({ ...params, providerLabel: 'mock' });
  },
};
