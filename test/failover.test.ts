import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/db.js';
import { executeRoute } from '../src/router/failover.js';
import { startMockUpstream, type MockUpstream } from './helpers/mockUpstream.js';
import { seedProvider } from './helpers/seed.js';
import type { RouteChainEntry, ChatRequest } from '../src/types.js';

const dataDir = mkdtempSync(join(tmpdir(), 'fp-failover-'));
const store = new Store(dataDir);

let upA: MockUpstream;
let upB: MockUpstream;

const REQ: ChatRequest = { model: 'mock-t1-pro', messages: [{ role: 'user', content: 'hi' }] };

function chain1(providerId: string, modelCode = 'mock-t1-pro'): RouteChainEntry[] {
  return [{ providerId, alias: 'mock-t1-pro', modelCode, score: 1 }];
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

describe('快速替补执行器（FR-04）', () => {
  it('主选成功：零切换', async () => {
    upA.setScenario('ok');
    const id = await seedProvider(store, dataDir, { name: '源A', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, chain1(id), REQ);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.outcome).toBe('primary_success');
      expect(r.json && (r.json as { choices: Array<{ message: { content: string } }> }).choices[0].message.content).toContain('hello from mock');
      expect(r.switches).toBe(0);
    }
  });

  it('429 → 立即切换替补源（不等同源重试）', async () => {
    upA.setScenario('429');
    upB.setScenario('ok');
    const a = await seedProvider(store, dataDir, { name: '限流源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '替补源', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], REQ);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.outcome).toBe('failover_success');
      expect(r.providerId).toBe(b);
      expect(r.switches).toBe(1);
    }
    expect(store.getProvider(a)?.state).toBe('cooling');
    const events = store.listEvents(10);
    expect(events.some((e) => e.kind === 'switch' && e.reasonCode === 'http_429')).toBe(true);
  });

  it('5xx → 切换替补', async () => {
    upA.setScenario('500');
    upB.setScenario('ok');
    const a = await seedProvider(store, dataDir, { name: '错误源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '替补源2', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], REQ);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.providerId).toBe(b);
  });

  it('连接失败（不可达地址）→ 切换替补', async () => {
    const dead = await seedProvider(store, dataDir, { name: '死源', baseUrl: 'http://127.0.0.1:1/v1', models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    upB.setScenario('ok');
    const b = await seedProvider(store, dataDir, { name: '活源', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, [chain1(dead)[0], chain1(b)[0]], REQ);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.providerId).toBe(b);
    expect(store.listEvents(10).some((e) => e.reasonCode === 'connect_error')).toBe(true);
  });

  it('流式首字节超时 → 切换替补（关闭对冲，验证超时路径）', async () => {
    upA.setScenario('slow'); // 4s 才发首字节，源超时 3s
    upB.setScenario('ok');
    const a = await seedProvider(store, dataDir, { name: '慢源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '快源', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const started = Date.now();
    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], { ...REQ, stream: true }, { hedgeMs: 0 });
    const elapsed = Date.now() - started;
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.providerId).toBe(b);
      expect(elapsed).toBeLessThan(4000); // 不等慢源出首字节
    }
    expect(store.listEvents(10).some((e) => e.reasonCode === 'first_byte_timeout')).toBe(true);
  }, 15_000);

  it('流式空响应（中断未产出内容）→ 切换替补', async () => {
    upA.setScenario('empty-stream');
    upB.setScenario('ok');
    const a = await seedProvider(store, dataDir, { name: '空流源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '正常源', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], { ...REQ, stream: true });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.providerId).toBe(b);
    expect(store.listEvents(10).some((e) => e.reasonCode === 'stream_interrupted')).toBe(true);
  });

  it('流式成功：透传 SSE 内容完整（含首块）', async () => {
    upA.setScenario('ok');
    const id = await seedProvider(store, dataDir, { name: 'SSE源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, chain1(id), { ...REQ, stream: true });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const text = await r.response.text();
      expect(text).toContain('data: {"id":"c1"');
      expect(text).toContain('[DONE]');
      expect(text).toContain('he'); // 首块已并入透传流
    }
  });

  it('计费类 4xx → 源转停用（FR-06③），切换替补', async () => {
    upA.setScenario('billing');
    upB.setScenario('ok');
    const a = await seedProvider(store, dataDir, { name: '欠费源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '干净源', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], REQ);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.providerId).toBe(b);
    expect(store.getProvider(a)?.state).toBe('disabled');
    expect(store.getProvider(a)?.stateReason).toContain('计费类错误');
  });

  it('唯一源 + 瞬态错误 → 指数退避后成功', async () => {
    const up = await startMockUpstream();
    up.setScenario('slow-then-ok');
    const id = await seedProvider(store, dataDir, { name: '唯一源', baseUrl: up.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, chain1(id), REQ);
    expect(r.ok).toBe(true);
    expect(up.calls()).toBeGreaterThanOrEqual(2); // 至少重试了一次
    await up.close();
  }, 15_000);

  it('全链耗尽 → 聚合错误与已尝试链', async () => {
    upA.setScenario('500');
    upB.setScenario('429');
    const a = await seedProvider(store, dataDir, { name: '5xx源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '429源', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], REQ);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.outcome).toBe('chain_exhausted');
      expect(r.tried.length).toBe(2);
      expect(r.tried[0].reason).toBe('http_5xx');
      expect(r.tried[1].reason).toBe('http_429');
    }
  });

  it('成功后回写健康样本与台账扣减（FR-03/FR-05）', async () => {
    upA.setScenario('ok');
    const id = await seedProvider(store, dataDir, { name: '记账源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const before = store.getQuota(id)!.remainingTokens!;

    const r = await executeRoute(store, dataDir, chain1(id), REQ);
    expect(r.ok).toBe(true);
    const health = store.getHealth(id)!;
    expect(health.successCount24h).toBe(1);
    expect(health.ewmaTtftMs).not.toBeNull();

    // settleUsage 非流式：usage 15 tokens
    const { settleUsage, extractUsage } = await import('../src/router/failover.js');
    if (r.ok) {
      const usage = extractUsage(r.json);
      expect(usage).not.toBeNull();
      expect(usage!.promptTokens + usage!.completionTokens).toBe(15);
      settleUsage(store, id, usage, '');
      expect(store.getQuota(id)!.remainingTokens).toBe(before - 15);
    }
  });
});

describe('P1 对冲式并发替补（hedged failover）', () => {
  it('慢源超对冲阈值 → 并发快源赛跑取快者；败者不冷却、不记失败样本', async () => {
    upA.setScenario('slow'); // 4s 才出首字节
    upB.setScenario('ok');
    const a = await seedProvider(store, dataDir, { name: '对冲慢源', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '对冲快源', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const started = Date.now();
    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], { ...REQ, stream: true }, { hedgeMs: 600 });
    const elapsed = Date.now() - started;
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.providerId).toBe(b);
      expect(r.outcome).toBe('failover_success');
      expect(r.switches).toBe(1);
      expect(r.ttftMs).toBeLessThan(2000); // 胜者是快源，TTFT ≈ 对冲阈值
    }
    expect(elapsed).toBeLessThan(3500); // 不等慢源 4s
    // 败者（慢源）被 abort：不进冷却、无失败样本（未产出内容，避免误伤健康度）
    expect(store.getProvider(a)?.state).toBe('available');
    const h = store.getHealth(a);
    expect(!h || h.failCount24h === 0).toBe(true);
    // 对冲胜出事件可见
    expect(store.listEvents(20).some((e) => e.detail.includes('对冲替补胜出'))).toBe(true);
  }, 15_000);

  it('对冲候选先真实失败 → 记账其失败，主选继续赛跑', async () => {
    upA.setScenario('slow');
    upB.setScenario('429');
    const a = await seedProvider(store, dataDir, { name: '慢主选', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '429替补', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });

    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], { ...REQ, stream: true }, { hedgeMs: 500 });
    // 429 替补真实失败要记账；慢主选最终首字节超时 → 全链耗尽
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.tried.length).toBe(2);
      const byReason = r.tried.map((t) => t.reason).sort();
      expect(byReason).toEqual(['first_byte_timeout', 'http_429']);
    }
    // 真实失败的 429 替补要进冷却；慢主选也因超时进冷却
    expect(store.getProvider(b)?.state).toBe('cooling');
    expect(store.getProvider(a)?.state).toBe('cooling');
  }, 15_000);

  it('主选在对冲阈值内出首字节 → 零切换、不发射对冲', async () => {
    upA.setScenario('ok');
    upB.setScenario('ok');
    const a = await seedProvider(store, dataDir, { name: '快主选', baseUrl: upA.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const b = await seedProvider(store, dataDir, { name: '未被发射源', baseUrl: upB.url, models: [{ modelCode: 'mock-t1-pro', alias: 'mock-t1-pro', tier: 'T1' }] });
    const callsBefore = upB.calls();

    const r = await executeRoute(store, dataDir, [chain1(a)[0], chain1(b)[0]], { ...REQ, stream: true }, { hedgeMs: 5000 });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.providerId).toBe(a);
      expect(r.outcome).toBe('primary_success');
      expect(r.switches).toBe(0);
    }
    expect(upB.calls()).toBe(callsBefore); // 对冲未发射
  }, 15_000);
});
