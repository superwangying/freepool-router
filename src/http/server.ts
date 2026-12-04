/**
 * HTTP 服务层（FR-07 统一端点 + FR-08 面板后台 API）
 * - /v1/chat/completions（OpenAI 兼容，流式+非流式）
 * - /v1/models
 * - /admin/*（面板后台：源管理 / 状态 / 事件 / 校准）
 * 仅绑定 127.0.0.1；/v1 与 /admin 需统一本地密钥（Bearer）。
 */
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { Readable } from 'node:stream';
import type { Store } from '../store/db.js';
import type { ChatRequest, ProviderType } from '../types.js';
import { buildChain, recoverCooling } from '../router/engine.js';
import { executeRoute, extractUsage, settleUsage } from '../router/failover.js';
import { addProvider, pauseProvider, resumeProvider, setFreeOnlyMode, addProviderKey, removeProviderKey } from '../service/providerService.js';
import { calibrateAll } from '../ledger/quota.js';
import { healthScore } from '../health/ewma.js';
import { maskSecret, decryptSecret } from '../secret/crypto.js';

export interface ServerDeps {
  store: Store;
  dataDir: string;
  port: number;
  localKey: string;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const buf = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(buf);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 10 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function checkAuth(req: IncomingMessage, localKey: string): boolean {
  const auth = req.headers.authorization ?? '';
  return auth === `Bearer ${localKey}`;
}

/** SSE 文本累计（用于流式 usage 粗估） */
function sseTextLength(chunk: string): number {
  let len = 0;
  for (const line of chunk.split('\n')) {
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (payload && payload !== '[DONE]') len += payload.length;
    }
  }
  return len;
}

export function createAppServer(deps: ServerDeps): Server {
  const { store, dataDir, localKey } = deps;

  const server = createServer(async (req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    try {
      // ---------- 面板静态页 ----------
      if (req.method === 'GET' && (url === '/' || url === '/panel')) {
        const { panelHtml } = await import('./panel.js');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(panelHtml);
        return;
      }

      // ---------- OpenAI 兼容端点 ----------
      if (url.startsWith('/v1/')) {
        if (!checkAuth(req, localKey)) {
          json(res, 401, { error: { message: '无效统一密钥', type: 'auth_error' } });
          return;
        }

        if (req.method === 'GET' && url === '/v1/models') {
          const providers = store.listProviders().filter((p) => p.state === 'available');
          const data = providers.flatMap((p) =>
            store.listModels(p.id)
              .filter((m) => m.enabled && m.tier !== 'blacklist')
              .map((m) => ({ id: m.alias, object: 'model', owned_by: p.name })),
          );
          json(res, 200, { object: 'list', data });
          return;
        }

        if (req.method === 'POST' && url === '/v1/chat/completions') {
          let body: ChatRequest;
          try {
            body = JSON.parse(await readBody(req)) as ChatRequest;
          } catch {
            json(res, 400, { error: { message: '请求体非法 JSON', type: 'invalid_request' } });
            return;
          }
          if (!body.model || !Array.isArray(body.messages)) {
            json(res, 400, { error: { message: '缺少 model 或 messages', type: 'invalid_request' } });
            return;
          }

          const built = buildChain(store, body.model, body);
          if (built.chain.length === 0) {
            store.insertEvent({
              ts: Date.now(), kind: 'error', providerId: null,
              fromProvider: null, toProvider: null, reasonCode: null,
              switchMs: null, detail: `全池不可用：${built.note}${built.blocked.length ? `，拦截 ${built.blocked.length} 源` : ''}`,
            });
            json(res, 502, {
              error: {
                message: `FreePool 全池不可用：${built.note}`,
                type: 'freepool_chain_exhausted',
                blocked: built.blocked,
              },
            });
            return;
          }

          const result = await executeRoute(store, dataDir, built.chain, body);

          if (!result.ok) {
            json(res, 502, {
              error: {
                message: 'FreePool 全链耗尽（已尝试所有替补）',
                type: 'freepool_chain_exhausted',
                tried: result.tried,
                elapsedMs: result.totalMs,
              },
            });
            return;
          }

          const meta = {
            'X-Freepool-Provider': encodeURIComponent(result.providerName), // header 值不可含非 ASCII
            'X-Freepool-Model': encodeURIComponent(result.modelCode),
            'X-Freepool-Outcome': result.outcome,
            'X-Freepool-Switches': String(result.switches),
            'X-Freepool-TTFT-Ms': String(result.ttftMs),
          };

          // 非流式：解析 usage 回记台账后返回
          if (!body.stream) {
            const text = result.json ? JSON.stringify(result.json) : '';
            const usage = extractUsage(result.json);
            settleUsage(store, result.providerId, usage, text);
            store.insertUsage({
              providerId: result.providerId, alias: result.alias, modelCode: result.modelCode,
              promptTokens: usage?.promptTokens ?? 0, completionTokens: usage?.completionTokens ?? 0, ok: true,
            });
            if (result.switches > 0) {
              store.insertEvent({
                ts: Date.now(), kind: 'switch', providerId: result.providerId,
                fromProvider: null, toProvider: result.providerId, reasonCode: null,
                switchMs: result.totalMs,
                detail: `切换成功（${result.outcome}）：TTFT ${result.ttftMs}ms / 总耗时 ${result.totalMs}ms`,
              });
            }
            res.writeHead(200, { ...meta, 'Content-Type': 'application/json; charset=utf-8' });
            res.end(text);
            return;
          }

          // 流式：透传 SSE，结束后按累计文本估算回记台账
          res.writeHead(200, { ...meta, 'Content-Type': result.response.headers.get('content-type') ?? 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
          let accLen = 0;
          const upstream = Readable.fromWeb(result.response.body as never);
          upstream.on('data', (c: Buffer) => { accLen += sseTextLength(c.toString('utf-8')); });
          upstream.on('end', () => {
            settleUsage(store, result.providerId, null, 'x'.repeat(accLen));
            store.insertUsage({
              providerId: result.providerId, alias: result.alias, modelCode: result.modelCode,
              promptTokens: Math.ceil(accLen / 3), completionTokens: Math.ceil(accLen / 4), ok: true,
            });
          });
          upstream.pipe(res);
          res.on('close', () => upstream.destroy());
          return;
        }

        json(res, 404, { error: { message: `未知端点 ${url}`, type: 'not_found' } });
        return;
      }

      // ---------- 面板后台 API ----------
      if (url.startsWith('/admin/')) {
        if (!checkAuth(req, localKey)) {
          json(res, 401, { error: '无效统一密钥' });
          return;
        }

        if (req.method === 'GET' && url === '/admin/state') {
          // 面板读取前执行冷却惰性恢复，呈现准确状态
          const providers = await Promise.all(store.listProviders().map((p) => recoverCooling(store, p)).map(async (p) => ({
            id: p.id,
            type: p.type,
            name: p.name,
            baseUrl: p.baseUrl,
            state: p.state,
            stateReason: p.stateReason,
            rpmLimit: p.rpmLimit,
            tpmLimit: p.tpmLimit,
            freeOnlyMode: p.freeOnlyMode,
            coolingUntil: p.coolingUntil,
            keyMasked: '****（本地加密存储）',
            keys: await Promise.all(store.listProviderKeys(p.id).map(async (k) => ({
              id: k.id,
              state: k.state,
              stateReason: k.stateReason,
              coolingUntil: k.coolingUntil,
              masked: maskSecret(await decryptSecret(k.keyEnc, dataDir)),
            }))),
            models: store.listModels(p.id).map((m) => ({ alias: m.alias, modelCode: m.modelCode, tier: m.tier, enabled: m.enabled })),
            quota: store.getQuota(p.id),
            health: store.getHealth(p.id),
            healthScore: Number(healthScore(store, p.id).toFixed(3)),
          })));
          json(res, 200, {
            providers,
            events: store.listEvents(50),
            blockedCount: store.countBlockedEvents(),
            generatedAt: Date.now(),
          });
          return;
        }

        if (req.method === 'POST' && url === '/admin/providers') {
          const payload = JSON.parse(await readBody(req)) as { type: ProviderType; apiKey: string; name?: string; baseUrl?: string };
          try {
            const r = await addProvider(store, dataDir, payload);
            json(res, 200, { ok: true, providerId: r.provider.id, modelCount: r.modelCount, qualified: r.qualified, modelSourceNote: r.modelSourceNote, keyMasked: maskSecret(payload.apiKey) });
          } catch (err) {
            json(res, 400, { ok: false, error: (err as Error).message });
          }
          return;
        }

        const providerAction = url.match(/^\/admin\/providers\/([^/]+)(\/(pause|resume|free_only))?$/);
        if (req.method === 'DELETE' && providerAction && !providerAction[2]) {
          store.deleteProvider(providerAction[1]);
          json(res, 200, { ok: true });
          return;
        }
        if (req.method === 'POST' && providerAction && providerAction[3]) {
          const id = providerAction[1];
          if (providerAction[3] === 'pause') pauseProvider(store, id);
          if (providerAction[3] === 'resume') resumeProvider(store, id);
          if (providerAction[3] === 'free_only') {
            const payload = JSON.parse(await readBody(req)) as { enabled: boolean };
            setFreeOnlyMode(store, id, payload.enabled);
          }
          json(res, 200, { ok: true });
          return;
        }

        // P1 Key 池管理：POST /admin/providers/:id/keys { apiKey } / DELETE /admin/providers/:id/keys/:keyId
        const keyRoute = url.match(/^\/admin\/providers\/([^/]+)\/keys(?:\/([^/]+))?$/);
        if (keyRoute) {
          const providerId = keyRoute[1];
          if (req.method === 'POST' && !keyRoute[2]) {
            const payload = JSON.parse(await readBody(req)) as { apiKey: string };
            try {
              const k = await addProviderKey(store, dataDir, providerId, payload.apiKey ?? '');
              json(res, 200, { ok: true, keyId: k.id, poolSize: store.countActiveKeys(providerId) });
            } catch (err) {
              json(res, 400, { ok: false, error: (err as Error).message });
            }
            return;
          }
          if (req.method === 'DELETE' && keyRoute[2]) {
            removeProviderKey(store, keyRoute[2]);
            json(res, 200, { ok: true });
            return;
          }
        }

        if (req.method === 'POST' && url === '/admin/calibrate') {
          const results = calibrateAll(store, store.listProviders());
          json(res, 200, { ok: true, results });
          return;
        }

        json(res, 404, { error: `未知管理端点 ${url}` });
        return;
      }

      json(res, 404, { error: 'not found' });
    } catch (err) {
      json(res, 500, { error: { message: (err as Error).message, type: 'internal' } });
    }
  });

  return server;
}

/** 解密某源密钥（内部用） */
export async function providerKey(store: Store, dataDir: string, providerId: string): Promise<string> {
  const p = store.getProvider(providerId);
  if (!p) throw new Error('provider not found');
  return decryptSecret(p.apiKeyEnc, dataDir);
}
