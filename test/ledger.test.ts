import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/db.js';
import { recordUsage, underSafetyMargin, isExhausted, calibrateProvider, refreshBoundaryPassed, isExpired } from '../src/ledger/quota.js';
import { seedProvider } from './helpers/seed.js';
import type { QuotaEntry } from '../src/types.js';

function makeStore(): Store {
  return new Store(mkdtempSync(join(tmpdir(), 'fp-ledger-')));
}

function quotaOf(partial: Partial<QuotaEntry>): QuotaEntry {
  return {
    providerId: 'pv_x',
    remainingTokens: 1000,
    grantedTokens: 1000,
    refreshCadence: 'daily',
    dailyRefreshTime: '00:00',
    expiresAt: null,
    safetyMarginTokens: 100,
    source: 'local_estimate',
    lastCalibratedAt: Date.now() - 86_400_000, // 一天前
    ...partial,
  };
}

describe('免费额度台账（FR-05）', () => {
  it('回记 token 消耗递减余量', async () => {
    const store = makeStore();
    const id = await seedProvider(store, tmpDataDir(store), {});
    recordUsage(store, id, 300);
    recordUsage(store, id, 200);
    expect(store.getQuota(id)?.remainingTokens).toBe(store.getQuota(id)!.grantedTokens - 500);
  });

  it('安全边际判定：余量 − 预估 < 边际 → 触发', () => {
    const q = quotaOf({ remainingTokens: 500, safetyMarginTokens: 100 });
    expect(underSafetyMargin(q, 300)).toBe(false); // 500-300=200 > 100
    expect(underSafetyMargin(q, 450)).toBe(true);  // 500-450=50 < 100
  });

  it('耗尽判定（余量归零；安全边际属 guard 拦截语义）', () => {
    expect(isExhausted(quotaOf({ remainingTokens: 0 }), 100)).toBe(true);
    expect(isExhausted(quotaOf({ remainingTokens: 150, safetyMarginTokens: 100 }), 100)).toBe(false); // 边际拦截由 guard 负责
    expect(isExhausted(quotaOf({ remainingTokens: 1000, safetyMarginTokens: 100 }), 100)).toBe(false);
    expect(isExhausted(quotaOf({ remainingTokens: null }), 100)).toBe(false); // 永久免费不限
  });

  it('有效期判定（百炼 90 天包过期）', () => {
    expect(isExpired(quotaOf({ expiresAt: '2020-01-01' }))).toBe(true);
    expect(isExpired(quotaOf({ expiresAt: '2999-12-31' }))).toBe(false);
    expect(isExpired(quotaOf({ expiresAt: null }))).toBe(false);
  });

  it('每日刷新边界判定', () => {
    const now = new Date();
    const q = quotaOf({ refreshCadence: 'daily', dailyRefreshTime: '00:00', lastCalibratedAt: now.getTime() - 3_600_000 });
    // 上次校准在 1h 前（昨天边界前？）——若 1h 前是昨天，则边界已过
    const last = new Date(q.lastCalibratedAt);
    const boundary = new Date(now); boundary.setHours(0, 0, 0, 0);
    expect(refreshBoundaryPassed(q, now)).toBe(last < boundary);
    const fresh = quotaOf({ lastCalibratedAt: Date.now() }); // 刚校准过
    expect(refreshBoundaryPassed(fresh, now)).toBe(false);
    const none = quotaOf({ refreshCadence: 'none' });
    expect(refreshBoundaryPassed(none, now)).toBe(false);
  });

  it('每日校准：daily 节奏余量重置 + 耗尽源自动复活', async () => {
    const store = makeStore();
    const id = await seedProvider(store, tmpDataDir(store), { state: 'exhausted', grantedTokens: 500_000, remainingTokens: 0 });
    const p = store.getProvider(id)!;
    const q = store.getQuota(id)!;
    const yesterday = new Date(Date.now() - 86_400_000);
    store.upsertQuota({ ...q, lastCalibratedAt: yesterday.getTime() });
    const r = calibrateProvider(store, p, store.getQuota(id)!);
    expect(r.changed).toBe(true);
    expect(store.getQuota(id)?.remainingTokens).toBe(500_000);
    expect(store.getProvider(id)?.state).toBe('available');
  });

  it('每日校准：一次性额度（none）过期 → 源置耗尽', async () => {
    const store = makeStore();
    const id = await seedProvider(store, tmpDataDir(store), { type: 'bailian', state: 'available' });
    const p = store.getProvider(id)!;
    const q = store.getQuota(id)!;
    store.upsertQuota({ ...q, refreshCadence: 'none', expiresAt: '2020-01-01' });
    const r = calibrateProvider(store, p, store.getQuota(id)!);
    expect(r.changed).toBe(true);
    expect(store.getProvider(id)?.state).toBe('exhausted');
  });

  it('永久免费（remaining=null）不触发拦截语义', () => {
    const q = quotaOf({ remainingTokens: null, safetyMarginTokens: 0 });
    expect(isExhausted(q, 1_000_000)).toBe(false);
    expect(underSafetyMargin(q, 1_000_000)).toBe(false);
  });

  it('每日校准：不限额源（remaining=null）不重置为 0（回归：曾致 5 源误判 exhausted）', async () => {
    const store = makeStore();
    // 不限额源：remaining=null 且 granted=0（Kenari/Agnes/NVIDIA/SF/AMD 落库形态）
    const id = await seedProvider(store, tmpDataDir(store), { state: 'available', grantedTokens: 0, remainingTokens: null });
    const p = store.getProvider(id)!;
    const q = store.getQuota(id)!;
    const yesterday = new Date(Date.now() - 86_400_000);
    store.upsertQuota({ ...q, lastCalibratedAt: yesterday.getTime() });
    const r = calibrateProvider(store, p, store.getQuota(id)!);
    expect(r.note).toBe('daily-refresh-unlimited');
    expect(r.changed).toBe(false);
    expect(store.getQuota(id)?.remainingTokens).toBeNull();
    expect(store.getProvider(id)?.state).toBe('available');
  });
});

function tmpDataDir(store: Store): string {
  return store.dataDir;
}
