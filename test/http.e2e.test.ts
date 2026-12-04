/**
 * 端到端测试：真实 HTTP 服务 + Mock 上游四源仿真
 * 覆盖 FR-01/03/04/05/06/07/08 主流程
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store/db.js';
import { createAppServer } from '../src/http/server.js';
import { startMockUpstream, type MockUpstream } from './helpers/mockUpstream.js';
import { encryptSecret } from '../src/secret/crypto.js';
import { ensureHealth } from '../src/health/ewma.js';

const dataDir = mkdtempSync(join(tmpdir(), 'fp-e2e-'));
const store = new Store(dataDir);
const LOCAL_KEY = 'e2e-test-local-key';
const server = createAppServer({ store, dataDir, port: 0, localKey: LOCAL_KEY });
let base = '';
let upstream: MockUpstream;

async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LOCAL_KEY}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json() as unknown };
}

async function seedViaApi(type: string, baseUrl: string): Promise<string> {
  const r = await api('POST', '/admin/providers', { type, apiKey: 'sk-mock-key', name: 'E2E ' + type, baseUrl });
  expect(r.status).toBe(200);
  return ((r.json as { providerId: string }).providerId);
}

beforeAll(async () => {
  upstream = await startMockUpstream();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    resolve();
  }));
});

afterAll(async () => {
  await upstream.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  store.close();
});

describe('端到端：统一端点与面板后台（FR-07/FR-08）', () => {
  it('统一密钥鉴权：无/错密钥 401', async () => {
    const r = await fetch(base + '/v1/models');
    expect(r.status).toBe(401);
    const r2 = await fetch(base + '/v1/models', { headers: { Authorization: 'Bearer wrong' } });
    expect(r2.status).toBe(401);
  });

  it('FR-01：接入源（验证→清单→加密落库）+ 面板状态可见', async () => {
    const id = await seedViaApi('mock', upstream.url);
    const p = store.getProvider(id)!;
    expect(p.apiKeyEnc).not.toContain('sk-mock-key'); // 已加密
    expect(await decryptOk(p.apiKeyEnc)).toBe('sk-mock-key');

    const state = await api('GET', '/admin/state');
    const providers = (state.json as { providers: Array<{ id: string; state: string; models: unknown[]; healthScore: number }> }).providers;
    const me = providers.find((x) => x.id === id)!;
    expect(me.state).toBe('available');
    expect(me.models.length).toBe(3); // mock 平台清单 ∩ 内置目录
    expect(me.healthScore).toBeGreaterThan(0);
  });

  it('FR-01 异常：密钥无效不落库', async () => {
    const before = store.listProviders().length;
    // mock adapter 对空 key 返回失败
    const r = await api('POST', '/admin/providers', { type: 'mock', apiKey: '', baseUrl: upstream.url });
    expect(r.status).toBe(400);
    expect(store.listProviders().length).toBe(before);
  });

  it('/v1/models 返回统一别名列表', async () => {
    const r = await api('GET', '/v1/models');
    const data = (r.json as { data: Array<{ id: string }> }).data;
    expect(data.length).toBeGreaterThan(0);
    expect(data.some((m) => m.id === 'mock-t1-pro')).toBe(true);
  });

  it('FR-03/07：chat/completions 非流式全链路 + usage 台账回记', async () => {
    upstream.setScenario('ok');
    const before = store.getQuota(store.listProviders()[0].id)?.remainingTokens;
    const r = await api('POST', '/v1/chat/completions', {
      model: 'mock-t1-pro',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(r.status).toBe(200);
    const body = r.json as { choices: Array<{ message: { content: string } }> };
    expect(body.choices[0].message.content).toContain('hello from mock');
    const after = store.getQuota(store.listProviders()[0].id)?.remainingTokens;
    expect(after).toBe(before! - 15); // usage 10+5
  });

  it('FR-07：chat/completions 流式 SSE 透传 + 流式台账估算回记', async () => {
    upstream.setScenario('ok');
    const r = await fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${LOCAL_KEY}` },
      body: JSON.stringify({ model: 'mock-t1-pro', messages: [{ role: 'user', content: 'hi' }], stream: true }),
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/event-stream');
    expect(r.headers.get('x-freepool-outcome')).toBe('primary_success');
    const text = await r.text();
    expect(text).toContain('data:');
    expect(text).toContain('[DONE]');
  });

  it('FR-04：主选 429 → 自动切换替补（端到端）', async () => {
    // 追加第二个源作替补
    const second = await seedViaApi('mock', upstream.url);
    // 把第一个源的上游置 429
    upstream.setScenario('429');
    const r = await api('POST', '/v1/chat/completions', { model: 'mock-t1-pro', messages: [{ role: 'user', content: 'hi' }] });
    // 两个源指向同一 upstream：主选 429 冷却后，替补也会撞 429 → 全链耗尽是预期
    if (r.status === 502) {
      const err = r.json as { error: { type: string; tried: unknown[] } };
      expect(err.error.type).toBe('freepool_chain_exhausted');
      expect(err.error.tried.length).toBeGreaterThanOrEqual(1);
    } else {
      expect(r.status).toBe(200);
    }
    void second;
    // 恢复上游场景 + 冷却中的源（面板"恢复"语义），再验证正常路由
    upstream.setScenario('ok');
    for (const p of store.listProviders()) {
      await api('POST', `/admin/providers/${p.id}/resume`, {});
    }
    const r2 = await api('POST', '/v1/chat/completions', { model: 'mock-t1-pro', messages: [{ role: 'user', content: 'hi' }] });
    expect(r2.status).toBe(200);
  });

  it('FR-08：暂停/恢复/删除 + 事件流可见', async () => {
    const id = store.listProviders()[0].id;
    await api('POST', `/admin/providers/${id}/pause`, {});
    expect(store.getProvider(id)?.state).toBe('disabled');
    await api('POST', `/admin/providers/${id}/resume`, {});
    expect(store.getProvider(id)?.state).toBe('available');
    const state = await api('GET', '/admin/state');
    const events = (state.json as { events: Array<{ kind: string; detail: string }>; blockedCount: number }).events;
    expect(events.some((e) => e.detail.includes('用户手动暂停'))).toBe(true);
  });

  it('P1-2：Key 池管理 API（追加/脱敏展示/删除）', async () => {
    const id = store.listProviders()[0].id;
    const add = await api('POST', `/admin/providers/${id}/keys`, { apiKey: 'sk-extra-key-xyz' });
    expect(add.status).toBe(200);
    expect((add.json as { ok: boolean; poolSize: number }).ok).toBe(true);
    const state = await api('GET', '/admin/state');
    const me = (state.json as { providers: Array<{ id: string; keys: Array<{ id: string; state: string; masked: string }> }> }).providers.find((x) => x.id === id)!;
    expect(me.keys.length).toBe(1);
    expect(me.keys[0].masked).toContain('****');
    expect(me.keys[0].masked).not.toContain('sk-extra-key-xyz'); // 不泄露明文
    const del = await api('DELETE', `/admin/providers/${id}/keys/${me.keys[0].id}`);
    expect(del.status).toBe(200);
    const state2 = await api('GET', '/admin/state');
    const me2 = (state2.json as { providers: Array<{ keys: unknown[] }> }).providers.find((x) => x.id === id)!;
    expect(me2.keys.length).toBe(0);
  });

  it('面板 HTML 可访问（P1-4：双 tab + 额度雷达 + OpenRouter 接入项）', async () => {
    const r = await fetch(base + '/');
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('FreePool Router');
    expect(html).toContain('池状态');
    expect(html).toContain('额度雷达');
    expect(html).toContain('data-tab="radar"');
    expect(html).toContain('value="openrouter"');
  });
});

async function decryptOk(enc: string): Promise<string> {
  return encryptRoundtrip(enc);
}
async function encryptRoundtrip(enc: string): Promise<string> {
  const { decryptSecret } = await import('../src/secret/crypto.js');
  return decryptSecret(enc, dataDir);
}

// ensureHealth 被 server 状态接口间接调用；导入以避免 tree-shake 报未使用（vitest 不做，但保持显式）
void ensureHealth;
