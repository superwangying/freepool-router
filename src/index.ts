/**
 * FreePool Router 入口：
 * 数据目录初始化 → 统一本地密钥生成 → 服务启动（仅 127.0.0.1）→ 每日校准定时器。
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto as crypto } from 'node:crypto';
import { Store } from './store/db.js';
import { createAppServer } from './http/server.js';
import { calibrateAll } from './ledger/quota.js';

const dataDir = process.env.FREEPOOL_DATA_DIR
  ? join(process.env.FREEPOOL_DATA_DIR)
  : join(process.cwd(), 'data');
const port = Number(process.env.FREEPOOL_PORT ?? 8787);

// 统一本地密钥（FR-07②：宿主填端点+统一密钥即可启用）
const configFile = join(dataDir, 'config.json');
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
let localKey: string;
if (existsSync(configFile)) {
  localKey = (JSON.parse(readFileSync(configFile, 'utf-8')) as { localKey: string }).localKey;
} else {
  const buf = new Uint8Array(24);
  crypto.getRandomValues(buf);
  localKey = Buffer.from(buf).toString('hex');
  writeFileSync(configFile, JSON.stringify({ localKey }, null, 2), { mode: 0o600 });
}

const store = new Store(dataDir);
const server = createAppServer({ store, dataDir, port, localKey });

server.listen(port, '127.0.0.1', () => {
  const providers = store.listProviders();
  console.log('='.repeat(56));
  console.log('FreePool Router 已启动（仅本机回环）');
  console.log(`  统一端点   : http://127.0.0.1:${port}/v1`);
  console.log(`  统一密钥   : ${localKey}`);
  console.log(`  面板       : http://127.0.0.1:${port}/`);
  console.log(`  数据目录   : ${dataDir}`);
  console.log(`  已接入免费源: ${providers.length}`);
  console.log('  宿主配置：baseURL = 统一端点，apiKey = 统一密钥');
  console.log('  防扣费保护已默认开启（仅免费模式）');
  console.log('='.repeat(56));
});

// 每日校准：每 60s 检查刷新边界（校准不阻塞在途请求，FR-05/共享规则）
setInterval(() => {
  try {
    calibrateAll(store, store.listProviders());
  } catch (err) {
    console.error('[calibrate] 失败:', (err as Error).message);
  }
}, 60_000).unref();

process.on('SIGINT', () => {
  store.close();
  server.close();
  process.exit(0);
});
