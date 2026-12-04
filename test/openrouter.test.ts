/**
 * P1-3 OpenRouter 海外兜底源：注册/接入流程/台账口径（每日 50 次折算）/T2 链尾路由。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/db.js';
import { getAdapter, listAdapters } from '../src/providers/registry.js';
import { addProvider } from '../src/service/providerService.js';
import { buildChain } from '../src/router/engine.js';
import { executeRoute } from '../src/router/failover.js';
import { startMockUpstream, type MockUpstream } from './helpers/mockUpstream.js';
import type { ChatRequest } from '../src/types.js';

const dataDir = mkdtempSync(join(tmpdir(), 'fp-or-'));
const store = new Store(dataDir);

let up: MockUpstream;
const REQ: ChatRequest = { model: 'ernie-5.5-flash-or', messages: [{ role: 'user', content: 'hi' }] };

beforeAll(async () => {
  up = await startMockUpstream();
  up.setScenario('ok');
});

afterAll(async () => {
  await up.close();
  store.close();
});

describe('P1-3 OpenRouter 兜底源', () => {
  it('适配器注册与默认口径', () => {
    const a = getAdapter('openrouter');
    expect(a.displayName).toContain('OpenRouter');
    expect(a.defaultBaseUrl).toBe('https://openrouter.ai/api/v1');
    expect(a.defaults.freeOnlyMode).toBe(true);
    expect(a.staticFreeModels.length).toBeGreaterThan(0);
    expect(a.staticFreeModels.every((m) => m.tier === 'T2' && m.modelCode.endsWith(':free'))).toBe(true);
    expect(listAdapters().some((x) => x.type === 'openrouter')).toBe(true);
  });

  it('台账口径：每日 50 次折算 200K tokens，daily 刷新，本地估算标注', () => {
    const q = getAdapter('openrouter').quotaDefaults;
    expect(q.refreshCadence).toBe('daily');
    expect(q.dailyRefreshTime).toBe('00:00');
    expect(q.grantedTokens).toBe(200_000);
    expect(q.remainingTokens).toBe(200_000);
    expect(q.source).toBe('local_estimate');
  });

  it('接入流程：验证→清单求交（平台清单与静态目录无交集→静态口径）→加密落库', async () => {
    const r = await addProvider(store, dataDir, { type: 'openrouter', apiKey: 'sk-or-test', baseUrl: up.url, name: '测试 OpenRouter' });
    expect(r.modelCount).toBe(4); // 静态口径（mock 平台清单与目录无交集）
    expect(r.qualified).toBe(true);
    expect(r.provider.apiKeyEnc).not.toContain('sk-or-test');

    const q = store.getQuota(r.provider.id)!;
    expect(q.remainingTokens).toBe(200_000);
    expect(q.refreshCadence).toBe('daily');

    const models = store.listModels(r.provider.id).map((m) => m.alias);
    expect(models).toContain('ernie-5.5-flash-or');
    expect(models).toContain('nemotron-lightning-or');
  });

  it('T2-only 兜底语义：无 T1 → 降级 T2 兜底链，路由成功', async () => {
    const id = store.listProviders().find((p) => p.type === 'openrouter')!.id;
    const built = buildChain(store, 'ernie-5.5-flash-or', REQ);
    expect(built.chain.length).toBeGreaterThan(0);
    expect(built.note).toContain('降级 T2 兜底');
    expect(built.chain[0].modelCode).toBe('baidu/ernie-5.5-flash-preview:free');

    const r = await executeRoute(store, dataDir, built.chain, REQ);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.providerId).toBe(id);
      expect(r.outcome).toBe('primary_success');
      // 台账扣减走 HTTP 层 settleUsage（executeRoute 不落 usage）；流式口径为文本长度估算
      const { settleUsage } = await import('../src/router/failover.js');
      settleUsage(store, id, null, 'x'.repeat(4000));
      const after = store.getQuota(id)!.remainingTokens!;
      expect(after).toBeLessThan(200_000);
    }
  });
});
