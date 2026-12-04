/**
 * 择优路由引擎（FR-03）：
 * 综合分 = 质量层级（硬门槛：T1 参与择优，T2 仅作替补链末端）+ 实测健康度 + 台账额度余量。
 * 得分最高者为主选，其余按分值降序生成替补链。
 */
import type { Store } from '../store/db.js';
import type { Provider, PoolModel, RouteChainEntry, ChatRequest } from '../types.js';
import { healthScore } from '../health/ewma.js';
import { quotaFactor, isExhausted } from '../ledger/quota.js';
import { estimateTokens, guardCall } from '../guard/billing.js';
import { tierForModel } from '../catalog/tiers.js';

/** 冷却恢复：coolingUntil 已过 → 自动回可用（惰性恢复，不阻塞；面板读取前调用以呈现准确状态） */
export function recoverCooling(store: Store, p: Provider): Provider {
  if (p.state === 'cooling' && p.coolingUntil !== null && Date.now() >= p.coolingUntil) {
    store.updateProviderState(p.id, 'available', '冷却结束自动恢复');
    return { ...p, state: 'available', coolingUntil: null };
  }
  return p;
}

export interface ChainBuildResult {
  chain: RouteChainEntry[];
  blocked: Array<{ providerId: string; reason: string }>;
  note: string;
}

/**
 * 构建选中链（主选 → 替补1 → 替补n）。
 * 入站模型名 auto → 全池择优；具体模型名 → 在该模型的多源之间择优。
 */
export function buildChain(store: Store, inputModel: string, req: ChatRequest): ChainBuildResult {
  const estimated = estimateTokens(req);
  const providers = store.listProviders().map((p) => recoverCooling(store, p));

  // 可路由池：启用 + 非 disabled/exhausted/pending_calibration + 台账未耗尽
  const candidates: Array<{ p: Provider; m: PoolModel; score: number }> = [];
  const blocked: ChainBuildResult['blocked'] = [];

  for (const p of providers) {
    if (p.state === 'disabled') continue;
    if (p.state === 'pending_calibration') continue;
    if (p.state === 'cooling') continue;
    if (p.state === 'exhausted') continue;

    const quota = store.getQuota(p.id);
    if (quota && isExhausted(quota, estimated)) {
      store.updateProviderState(p.id, 'exhausted', '台账判定额度不足（安全边际内）');
      store.insertEvent({
        ts: Date.now(), kind: 'exhausted', providerId: p.id,
        fromProvider: p.id, toProvider: null, reasonCode: null,
        switchMs: null, detail: `额度不足（余量 ${quota.remainingTokens}），源置耗尽`,
      });
      continue;
    }

    const models = store.listModels(p.id).filter((m) => m.enabled && m.tier !== 'blacklist');
    // 目录口径黑名单兜底（存储层级可能被自定义改过，目录是权威）
    const nonBlacklisted = models.filter((m) => tierForModel(p.type, m.modelCode) !== 'blacklist');
    const matched = inputModel === 'auto'
      ? nonBlacklisted
      : nonBlacklisted.filter((m) => m.alias === inputModel || m.modelCode === inputModel);
    if (matched.length === 0) continue;

    // FR-06 闸门：预估超免费余量 → 本地拦截不发起调用
    const guard = guardCall(p, quota, estimated);
    if (!guard.allowed) {
      blocked.push({ providerId: p.id, reason: guard.reason ?? '付费风险拦截' });
      store.insertEvent({
        ts: Date.now(), kind: 'block', providerId: p.id,
        fromProvider: p.id, toProvider: null, reasonCode: 'billing_risk_blocked',
        switchMs: null, detail: guard.reason ?? '付费风险拦截',
      });
      continue;
    }

    const hf = healthScore(store, p.id);
    const qf = quotaFactor(quota);
    const score = hf * 0.6 + qf * 0.4;

    // 同源多模型：取该源内最优一个（避免同源占满链条）
    const best = matched.reduce((a, b) => (tierRank(a.tier) < tierRank(b.tier) ? a : b));
    candidates.push({ p, m: best, score });
  }

  // 质量层级硬门槛：T1 参与择优；T2 仅作替补链末端与兜底
  const t1 = candidates.filter((c) => c.m.tier === 'T1').sort((a, b) => b.score - a.score);
  const t2 = candidates.filter((c) => c.m.tier === 'T2').sort((a, b) => b.score - a.score);

  const picked = t1.length > 0 ? [...t1, ...t2] : t2; // T1 按分排前，T2 拼链尾；无 T1 时 T2 兜底
  let note = '';
  if (t1.length === 0 && t2.length > 0) note = '无 T1 优质模型可用，降级 T2 兜底';
  if (candidates.length === 0) note = '可路由池为空';

  const chain: RouteChainEntry[] = picked.map((c) => ({
    providerId: c.p.id,
    alias: c.m.alias,
    modelCode: c.m.modelCode,
    score: Number(c.score.toFixed(4)),
  }));

  return { chain, blocked, note };
}

function tierRank(t: PoolModel['tier']): number {
  return t === 'T1' ? 0 : 1;
}

/** 目标平台真实层级（目录口径） */
export function effectiveTier(providerType: Provider['type'], modelCode: string): PoolModel['tier'] {
  return tierForModel(providerType, modelCode);
}
