/**
 * Mock 上游仿真服务器（测试专用）：可编程场景控制，模拟四源 OpenAI 兼容行为。
 * 场景：ok / 429 / 401 / 500 / slow / break-stream / empty-stream / billing / slow-then-ok
 * 支持按 Key 区分场景（Key 池测试）：setKeyScenario(keySuffix, scenario)
 */
import { createServer, type Server } from 'node:http';

export type MockScenario = 'ok' | '429' | '401' | '500' | 'slow' | 'break-stream' | 'empty-stream' | 'billing' | 'slow-then-ok';

export interface MockUpstream {
  url: string;
  setScenario(s: MockScenario): void;
  setKeyScenario(keySuffix: string, s: MockScenario | null): void;
  calls(): number;
  close(): Promise<void>;
}

const SSE_CHUNKS = [
  'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"he"},"finish_reason":null}]}\n\n',
  'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"llo"},"finish_reason":null}]}\n\n',
  'data: {"id":"c1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
  'data: [DONE]\n\n',
];

const OK_JSON = JSON.stringify({
  id: 'chatcmpl-1',
  object: 'chat.completion',
  choices: [{ index: 0, message: { role: 'assistant', content: 'hello from mock' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
});

export function startMockUpstream(): Promise<MockUpstream> {
  let scenario: MockScenario = 'ok';
  let callCount = 0;
  const keyScenarios = new Map<string, MockScenario>();

  const server: Server = createServer((req, res) => {
    if (req.url?.startsWith('/__scenario')) {
      // 场景控制端点（仅测试用）
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const payload = JSON.parse(Buffer.concat(chunks).toString()) as
          { scenario?: MockScenario; keySuffix?: string; keyScenario?: MockScenario | null };
        if (payload.keySuffix !== undefined) {
          if (payload.keyScenario === null) keyScenarios.delete(payload.keySuffix);
          else keyScenarios.set(payload.keySuffix, payload.keyScenario!);
        } else {
          scenario = payload.scenario ?? 'ok';
        }
        res.writeHead(200); res.end('ok');
      });
      return;
    }
    callCount += 1;

    // Key 级场景覆盖：Authorization 尾部命中 keySuffix 时使用专属场景（Key 池轮换测试）
    const auth = String(req.headers.authorization ?? '');
    let effective: MockScenario = scenario;
    for (const [suffix, s] of keyScenarios) {
      if (auth.endsWith(suffix)) { effective = s; break; }
    }

    if (req.url?.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock-t1-pro' }, { id: 'mock-t1-flash' }, { id: 'mock-t2-lite' }] }));
      return;
    }

    const respond = (): void => {
      switch (effective) {
        case '429':
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'rate limited' } }));
          return;
        case '401':
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
          return;
        case '500':
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'internal error' } }));
          return;
        case 'billing':
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { code: 'Arrearage', message: '免费额度已用尽，账户欠费' } }));
          return;
        case 'slow':
          // 慢首字节：4s 后才发（默认 mock 源首字节超时 3s → 触发 first_byte_timeout）
          res.on('error', () => {}); // 客户端对冲取消/超时中止时忽略写错误
          setTimeout(() => {
            if (!res.writableEnded && !res.socket?.destroyed) {
              res.writeHead(200, { 'Content-Type': 'text/event-stream' });
              res.end(SSE_CHUNKS.join(''));
            }
          }, 4000);
          return;
        case 'slow-then-ok':
          // 第二次调用起正常（供退避重试测试）
          if (callCount > 1) { scenario = 'ok'; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(OK_JSON); }
          else { res.writeHead(500); res.end('{"error":"boom"}'); }
          return;
        case 'empty-stream':
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.end(); // 立即结束、零内容 → stream_interrupted
          return;
        case 'break-stream':
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(SSE_CHUNKS[0]);
          setTimeout(() => { res.destroy(); }, 100); // 流中途断连
          return;
        case 'ok':
        default:
          if (req.headers['content-type']?.includes('application/json')) {
            const chunks: Buffer[] = [];
            req.on('data', (c: Buffer) => chunks.push(c));
            req.on('end', () => {
              const body = JSON.parse(Buffer.concat(chunks).toString()) as { stream?: boolean };
              if (body.stream) {
                res.writeHead(200, { 'Content-Type': 'text/event-stream' });
                res.end(SSE_CHUNKS.join(''));
              } else {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(OK_JSON);
              }
            });
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(OK_JSON);
      }
    };
    respond();
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}/v1`,
        setScenario: (s) => { scenario = s; },
        setKeyScenario: (keySuffix, s) => {
          if (s === null) keyScenarios.delete(keySuffix);
          else keyScenarios.set(keySuffix, s);
        },
        calls: () => callCount,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}
