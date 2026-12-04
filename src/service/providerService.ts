/**
 * Provider 管理服务（FR-01 免费源接入流程）：
 * 连通性验证 → 拉取免费模型清单与额度初值 → 加密落库。密钥无效不落库。
 */
import { randomUUID } from 'node:crypto';
import type { Store } from '../store/db.js';
import type { ProviderType, Provider, ProviderKeyRecord } from '../types.js';
import { getAdapter } from '../providers/registry.js';
import { encryptSecret } from '../secret/crypto.js';
import { ensureHealth } from '../health/ewma.js';
import { evaluateSourceQualification } from '../catalog/tiers.js';

export interface AddProviderInput {
  type: ProviderType;
  apiKey: string;
  name?: string;
  baseUrl?: string;
}

export interface AddProviderResult {
  provider: Provider;
  modelCount: number;
  qualified: boolean;
  modelSourceNote: string;
}

export async function addProvider(store: Store, dataDir: string, input: AddProviderInput): Promise<AddProviderResult> {
  const adapter = getAdapter(input.type);
  const baseUrl = input.baseUrl?.trim() || adapter.defaultBaseUrl;

  // ① 连通性验证：密钥无效 → 明确错误不落库（FR-01 异常）
  const v = await adapter.validateKey(baseUrl, input.apiKey);
  if (!v.ok) {
    throw new Error(`密钥验证失败：${v.error ?? '未知错误'}`);
  }

  // ② 拉取账号可用模型清单；平台无清单接口或不可达 → 静态口径初始化（不阻塞接入）
  let platformModels: string[] | null = null;
  try {
    platformModels = await adapter.fetchModels(baseUrl, input.apiKey);
  } catch {
    platformModels = null;
  }
  const staticCodes = adapter.staticFreeModels.map((m) => m.modelCode);
  const modelSourceNote =
    platformModels && platformModels.length > 0
      ? '平台清单 ∩ 内置免费目录'
      : '内置免费目录（平台无清单接口或未可达，标注本地估算）';
  const effectiveCodes =
    platformModels && platformModels.length > 0
      ? staticCodes.filter((c) => platformModels!.includes(c))
      : staticCodes;
  const finalCodes = effectiveCodes.length > 0 ? effectiveCodes : staticCodes;

  // ③ 落库（密钥 AES-256-GCM 加密）
  const now = Date.now();
  const provider: Provider = {
    id: `pv_${randomUUID().slice(0, 8)}`,
    type: input.type,
    name: input.name?.trim() || adapter.displayName,
    baseUrl,
    apiKeyEnc: await encryptSecret(input.apiKey, dataDir),
    state: 'available',
    stateReason: '',
    rpmLimit: adapter.defaults.rpmLimit,
    tpmLimit: adapter.defaults.tpmLimit,
    cooldownMs: adapter.defaults.cooldownMs,
    firstByteTimeoutMs: adapter.defaults.firstByteTimeoutMs,
    freeOnlyMode: adapter.defaults.freeOnlyMode,
    coolingUntil: null,
    createdAt: now,
    updatedAt: now,
  };
  store.insertProvider(provider);

  for (const sm of adapter.staticFreeModels) {
    if (!finalCodes.includes(sm.modelCode)) continue;
    store.upsertModel({
      id: `${provider.id}:${sm.modelCode}`,
      providerId: provider.id,
      alias: sm.alias,
      modelCode: sm.modelCode,
      tier: sm.tier,
      enabled: true,
    });
  }

  // 额度台账初值（平台口径 / 本地估算）
  const q = { ...adapter.quotaDefaults, providerId: provider.id, lastCalibratedAt: now };
  store.upsertQuota(q);

  // 健康记录：中性初值 + 观察期
  ensureHealth(store, provider.id);

  const models = store.listModels(provider.id);
  const qual = evaluateSourceQualification(models);
  if (!qual.qualified) {
    store.insertEvent({
      ts: now, kind: 'state_change', providerId: provider.id,
      fromProvider: null, toProvider: null, reasonCode: null,
      switchMs: null, detail: '该源无合格免费模型（无 T1/T2），暂不参与路由',
    });
  }

  return { provider, modelCount: models.length, qualified: qual.qualified, modelSourceNote };
}

export function pauseProvider(store: Store, id: string): void {
  store.updateProviderState(id, 'disabled', '用户手动暂停');
  store.insertEvent({
    ts: Date.now(), kind: 'state_change', providerId: id,
    fromProvider: id, toProvider: null, reasonCode: null,
    switchMs: null, detail: '用户手动暂停源',
  });
}

export function resumeProvider(store: Store, id: string): void {
  store.updateProviderState(id, 'available', '用户手动恢复');
  store.insertEvent({
    ts: Date.now(), kind: 'state_change', providerId: id,
    fromProvider: id, toProvider: null, reasonCode: null,
    switchMs: null, detail: '用户手动恢复源',
  });
}

export function setFreeOnlyMode(store: Store, id: string, enabled: boolean): void {
  // FR-06②：放开仅免费模式需显式确认（面板二次确认后调用）
  store.updateProviderFields(id, { freeOnlyMode: enabled });
  store.insertEvent({
    ts: Date.now(), kind: 'state_change', providerId: id,
    fromProvider: null, toProvider: null, reasonCode: null,
    switchMs: null, detail: enabled ? '开启仅免费模式（防扣费拦截生效）' : '关闭仅免费模式（用户显式确认，付费风险自负）',
  });
}

// ---------- P1：同渠道多 Key 池（gpt-load 借鉴） ----------

/** 向源追加一个 Key（加密落库；有效性由实际调用验证，429/401 时按 Key 级处理） */
export async function addProviderKey(store: Store, dataDir: string, providerId: string, apiKey: string): Promise<ProviderKeyRecord> {
  const p = store.getProvider(providerId);
  if (!p) throw new Error('源不存在');
  const trimmed = apiKey.trim();
  if (!trimmed) throw new Error('apiKey 不能为空');
  const now = Date.now();
  const key: ProviderKeyRecord = {
    id: `pk_${randomUUID().slice(0, 8)}`,
    providerId,
    keyEnc: await encryptSecret(trimmed, dataDir),
    state: 'active',
    stateReason: '',
    coolingUntil: null,
    lastUsedAt: 0,
    createdAt: now,
    updatedAt: now,
  };
  store.insertProviderKey(key);
  store.insertEvent({
    ts: now, kind: 'state_change', providerId,
    fromProvider: null, toProvider: null, reasonCode: null,
    switchMs: null, detail: `追加 Key（${maskKey(trimmed)}），进入 Key 池轮询`,
  });
  return key;
}

export function removeProviderKey(store: Store, keyId: string): void {
  store.db.prepare('DELETE FROM provider_keys WHERE id = ?').run(keyId);
}

function maskKey(k: string): string {
  return k.length <= 8 ? '****' : `${k.slice(0, 6)}****${k.slice(-4)}`;
}
