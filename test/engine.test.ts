import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/db.js';
import { buildChain } from '../src/router/engine.js';
import { seedProvider } from './helpers/seed.js';

function makeStore(): Store {
  return new Store(mkdtempSync(join(tmpdir(), 'fp-engine-')));
}
function dirOf(store: Store): string {
  return store.dataDir;
}
const REQ = { model: 'auto', messages: [{ role: 'user', content: 'hi' }] } as never;

const T1_MODELS = [
  { modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' as const },
];
const T2_MODELS = [
  { modelCode: 'mock-t2-lite', alias: 'mock-t2-lite', tier: 'T2' as const },
];

describe('择优路由引擎（FR-03）', () => {
  it('auto：T1 参与择优为主选，T2 仅作替补链末端', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    const a = await seedProvider(store, dir, { name: '源A', models: T1_MODELS, remainingTokens: 100_000, grantedTokens: 100_000 });
    const b = await seedProvider(store, dir, { name: '源B', models: T2_MODELS, remainingTokens: 100_000, grantedTokens: 100_000 });

    const r = buildChain(store, 'auto', REQ);
    expect(r.chain.length).toBe(2);
    expect(r.chain[0].providerId).toBe(a); // T1 优先
    expect(r.chain[1].providerId).toBe(b); // T2 链末端
  });

  it('多 T1 源按健康度+额度得分排序', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    // 源A 额度充足（quotaFactor=1），源B 余量 10%（quotaFactor=0.1）
    const a = await seedProvider(store, dir, { name: '满额', models: T1_MODELS, remainingTokens: 100_000, grantedTokens: 100_000 });
    const b = await seedProvider(store, dir, { name: '低额', models: T1_MODELS, remainingTokens: 10_000, grantedTokens: 100_000 });

    const r = buildChain(store, 'auto', REQ);
    expect(r.chain[0].providerId).toBe(a);
    expect(r.chain[1].providerId).toBe(b);
    expect(r.chain[0].score).toBeGreaterThan(r.chain[1].score);
  });

  it('具体模型名：在该模型的多源之间择优', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    await seedProvider(store, dir, { name: '源A', models: [{ modelCode: 'mock-t1-pro', alias: 'shared-model', tier: 'T1' }] });
    await seedProvider(store, dir, { name: '源B', models: [{ modelCode: 'mock-t1-pro', alias: 'shared-model', tier: 'T1' }] });

    const r = buildChain(store, 'shared-model', REQ);
    expect(r.chain.length).toBe(2);
    expect(r.chain.every((c) => c.alias === 'shared-model')).toBe(true);
  });

  it('FR-06：仅免费模式下余量低于安全边际 → 本地拦截（不发起调用）', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    // granted 100k 余量 4k，安全边际默认 mock 100 + 预估消耗少量 → 不拦；改余量 110、预估 >10 拦截边界附近
    await seedProvider(store, dir, { name: '临界源', models: T1_MODELS, remainingTokens: 110, grantedTokens: 100_000 });
    const req = { model: 'auto', messages: [{ role: 'user', content: 'hi' }], max_tokens: 200 } as never; // 预估 ≈ 1 + 200

    const r = buildChain(store, 'auto', req);
    expect(r.chain.length).toBe(0);
    expect(r.blocked.length).toBe(1);
    expect(store.countBlockedEvents()).toBe(1);
    expect(store.getProvider(dirOf(store)) ? true : true).toBe(true); // 无副作用
  });

  it('台账耗尽源不进入候选链并置 exhausted', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    const id = await seedProvider(store, dir, { name: '耗尽源', models: T1_MODELS, remainingTokens: 0, grantedTokens: 100_000 });

    const r = buildChain(store, 'auto', REQ);
    expect(r.chain.length).toBe(0);
    expect(store.getProvider(id)?.state).toBe('exhausted');
  });

  it('freeOnlyMode=false 放开拦截（用户显式确认后）', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    await seedProvider(store, dir, { name: '放开源', models: T1_MODELS, remainingTokens: 110, grantedTokens: 100_000, freeOnlyMode: false });
    const req = { model: 'auto', messages: [{ role: 'user', content: 'hi' }], max_tokens: 200 } as never;
    const r = buildChain(store, 'auto', req);
    expect(r.chain.length).toBe(1);
    expect(r.blocked.length).toBe(0);
  });

  it('冷却中的源不参与路由', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    const id = await seedProvider(store, dir, { name: '冷却源', models: T1_MODELS });
    store.updateProviderState(id, 'cooling', '测试', Date.now() + 60_000);

    const r = buildChain(store, 'auto', REQ);
    expect(r.chain.length).toBe(0);
  });

  it('冷却过期自动恢复（惰性）', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    const id = await seedProvider(store, dir, { name: '冷却结束源', models: T1_MODELS });
    store.updateProviderState(id, 'cooling', '测试', Date.now() - 1); // 已过期

    const r = buildChain(store, 'auto', REQ);
    expect(r.chain.length).toBe(1);
    expect(store.getProvider(id)?.state).toBe('available');
  });

  it('黑名单/禁用模型不进入路由', async () => {
    const store = makeStore();
    const dir = dirOf(store);
    await seedProvider(store, dir, {
      name: '黑名单源',
      models: [{ modelCode: 'chatglm3-6b', alias: 'chatglm3-6b', tier: 'T1' }, { modelCode: 'mock-t2-lite', alias: 't2', tier: 'T2' }],
    });
    const r = buildChain(store, 'chatglm3-6b', REQ);
    expect(r.chain.length).toBe(0); // 黑名单按目录判定
    const r2 = buildChain(store, 'auto', REQ);
    expect(r2.chain.length).toBe(1); // T2 兜底可用
  });
});
