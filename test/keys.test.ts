/**
 * P1-2 同渠道多 Key 池轮询（gpt-load 借鉴）：
 * 429 → Key 级冷却同源轮换；401/403 → Key 停用轮换；全池不可用 → 源级冷却/切换。
 * 无 Key 池记录的源回退主 Key（provider.apiKeyEnc，行为与 P0 一致）。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/db.js';
import { executeRoute } from '../src/router/failover.js';
import { startMockUpstream, type MockUpstream } from './helpers/mockUpstream.js';
import { seedProvider } from './helpers/seed.js';
import type { RouteChainEntry, ChatRequest } from '../src/types.js';

const dataDir = mkdtempSync(join(tmpdir(), 'fp-keys-'));
const store = new Store(dataDir);

let upA: MockUpstream;
let upB: MockUpstream;

const REQ: ChatRequest = { model: 'mock-t1-pro', messages: [{ role: 'user', content: 'hi' }] };

function chain1(providerId: string): RouteChainEntry[] {
  return [{ providerId, alias: 'mock-t1-pro', modelCode: 'mock-t1-pro', score: 1 }];
}

beforeAll(async () => {
  upA = await startMockUpstream();
  upB = await startMockUpstream();
});

afterAll(async () => {
  await upA.close();
  await upB.close();
  store.close();
});

describe('P1-2 Key 池轮换', () => {
  it('主 Key 429 → Key 级冷却，轮换下一 Key 同源成功（源不冷却）', async () => {
    upA.setScenario('ok');
    upA.setKeyScenario('sk-key-1', '429');
    const id = await seedProvider(store, dataDir, {
      name: 'Key池源', baseUrl: upA.url, keys: ['sk-key-1', 'sk-key-2'],
      models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }],
    });

    const r = await executeRoute(store, dataDir, chain1(id), REQ);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.providerId).toBe(id);
      expect(r.outcome).toBe('primary_success'); // 同源 Key 轮换不算切换
      expect(r.switches).toBe(0);
    }
    // 源不进冷却；429 的 Key 冷却，另一 Key 仍 active
    expect(store.getProvider(id)?.state).toBe('available');
    const keys = store.listProviderKeys(id);
    const cooled = keys.find((k) => k.state === 'cooling');
    const active = keys.find((k) => k.state === 'active');
    expect(cooled).toBeDefined();
    expect(active).toBeDefined();
    expect(store.listEvents(10).some((e) => e.detail.includes('Key 限速'))).toBe(true);
  });

  it('主 Key 401 → Key 停用，轮换下一 Key 成功', async () => {
    upA.setScenario('ok');
    upA.setKeyScenario('sk-key-1', '401');
    const id = await seedProvider(store, dataDir, {
      name: '鉴权源', baseUrl: upA.url, keys: ['sk-key-1', 'sk-key-2'],
      models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }],
    });

    const r = await executeRoute(store, dataDir, chain1(id), REQ);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.providerId).toBe(id);
    expect(store.getProvider(id)?.state).toBe('available');
    const keys = store.listProviderKeys(id);
    expect(keys.find((k) => k.state === 'disabled')).toBeDefined();
    expect(keys.find((k) => k.state === 'active')).toBeDefined();
    expect(store.listEvents(10).some((e) => e.detail.includes('Key 鉴权失败'))).toBe(true);
  });

  it('全部 Key 限速 → Key 池耗尽升级为源级冷却，切换替补源', async () => {
    upA.setKeyScenario('sk-key-1', null); // 清理上一用例的 Key 级场景残留
    upA.setKeyScenario('sk-key-2', null);
    upA.setScenario('429'); // 所有 Key 都撞 429
    upB.setScenario('ok');
    const a = await seedProvider(store, dataDir, {
      name: '全限速源', baseUrl: upA.url, keys: ['sk-key-1', 'sk-key-2'],
      models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }],
    });
    const b = await seedProvider(store, dataDir, {
      name: '替补源', baseUrl: upB.url,
      models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }],
    });

    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], REQ);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.providerId).toBe(b);
    // Key 池升级源级：a 冷却，双 Key 均冷却
    expect(store.getProvider(a)?.state).toBe('cooling');
    expect(store.listProviderKeys(a).every((k) => k.state === 'cooling')).toBe(true);
  });

  it('Key 冷却过期 → 惰性恢复 active（读路径自愈）', async () => {
    const id = await seedProvider(store, dataDir, {
      name: '恢复源', baseUrl: 'http://127.0.0.1:1/v1', keys: ['sk-key-1'],
      models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }],
    });
    const k = store.listProviderKeys(id)[0];
    store.updateProviderKeyState(k.id, 'cooling', '测试冷却', Date.now() - 1000);
    expect(store.countActiveKeys(id)).toBe(1); // pick 前惰性恢复
    expect(store.listProviderKeys(id)[0].state).toBe('active');
  });

  it('轮询顺序：最久未用优先（LRU 轮转）', async () => {
    const id = await seedProvider(store, dataDir, {
      name: 'LRU源', baseUrl: 'http://127.0.0.1:1/v1', keys: ['sk-key-1', 'sk-key-2', 'sk-key-3'],
      models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }],
    });
    const picked: string[] = [];
    for (let i = 0; i < 3; i++) {
      const k = store.pickProviderKey(id);
      expect(k).not.toBeNull();
      picked.push(k!.keyEnc);
    }
    // 三次轮询命中三个不同 Key（密文不同）
    expect(new Set(picked).size).toBe(3);
    // 第四次回到最先使用的 Key
    const again = store.pickProviderKey(id);
    expect(again!.keyEnc).toBe(picked[0]);
  });

  it('无 Key 池记录 → 回退主 Key（P0 行为不变）', async () => {
    upA.setScenario('ok');
    const id = await seedProvider(store, dataDir, {
      name: '主Key源', baseUrl: upA.url,
      models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }],
    });
    const r = await executeRoute(store, dataDir, chain1(id), REQ);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.providerId).toBe(id);
    expect(store.listProviderKeys(id).length).toBe(0);
  });
});
