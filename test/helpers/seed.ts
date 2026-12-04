/**
 * 测试种子工具：直接构造 Store 中的 Provider / 模型 / 台账（绕过网络验证）
 */
import { randomUUID } from 'node:crypto';
import type { Store } from '../../src/store/db.js';
import type { ProviderType, Tier, ProviderState } from '../../src/types.js';
import { getAdapter } from '../../src/providers/registry.js';
import { encryptSecret } from '../../src/secret/crypto.js';

export interface SeedOptions {
  type?: ProviderType;
  name?: string;
  baseUrl?: string;
  state?: ProviderState;
  stateReason?: string;
  freeOnlyMode?: boolean;
  remainingTokens?: number | null;
  grantedTokens?: number;
  tier?: Tier;
  models?: Array<{ modelCode: string; alias: string; tier: Tier }>;
  /** P1 Key 池：追加到 provider_keys 的明文 Key 列表（测试用 sk-key-1 / sk-key-2 便于 mock 按 Key 定场景） */
  keys?: string[];
}

export async function seedProvider(store: Store, dataDir: string, opts: SeedOptions = {}): Promise<string> {
  const adapter = getAdapter(opts.type ?? 'mock');
  const now = Date.now();
  const id = `pv_${randomUUID().slice(0, 8)}`;
  const provider = {
    id,
    type: opts.type ?? 'mock',
    name: opts.name ?? 'Mock 源',
    baseUrl: opts.baseUrl ?? 'http://127.0.0.1:1/v1',
    apiKeyEnc: await encryptSecret('sk-test-key', dataDir),
    state: opts.state ?? 'available',
    stateReason: opts.stateReason ?? '',
    rpmLimit: adapter.defaults.rpmLimit,
    tpmLimit: adapter.defaults.tpmLimit,
    cooldownMs: 500, // 测试用短冷却
    firstByteTimeoutMs: adapter.defaults.firstByteTimeoutMs,
    freeOnlyMode: opts.freeOnlyMode ?? true,
    coolingUntil: null,
    createdAt: now,
    updatedAt: now,
  };
  store.insertProvider(provider);

  const models = opts.models ?? adapter.staticFreeModels;
  for (const m of models) {
    store.upsertModel({
      id: `${id}:${m.modelCode}`,
      providerId: id,
      alias: m.alias,
      modelCode: m.modelCode,
      tier: m.tier,
      enabled: true,
    });
  }

  const q = {
    ...adapter.quotaDefaults,
    providerId: id,
    remainingTokens: opts.remainingTokens !== undefined ? opts.remainingTokens : adapter.quotaDefaults.remainingTokens,
    grantedTokens: opts.grantedTokens ?? adapter.quotaDefaults.grantedTokens,
    lastCalibratedAt: now,
  };
  store.upsertQuota(q);

  for (const plain of opts.keys ?? []) {
    const now2 = Date.now();
    store.insertProviderKey({
      id: `pk_${randomUUID().slice(0, 8)}`,
      providerId: id,
      keyEnc: await encryptSecret(plain, dataDir),
      state: 'active',
      stateReason: '',
      coolingUntil: null,
      lastUsedAt: 0,
      createdAt: now2,
      updatedAt: now2,
    });
  }
  return id;
}
