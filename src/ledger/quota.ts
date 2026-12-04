/**
 * 免费额度台账与每日校准（FR-05）+ 安全边际（共享规则）
 * 三元属性：余量 / 刷新节奏 / 有效期。
 * 剩余 null = 平台永久免费或无 token 口径（不拦截）。
 */
import type { Store } from '../store/db.js';
import type { QuotaEntry, Provider } from '../types.js';

/** 每次成功调用回记 token 消耗 */
export function recordUsage(store: Store, providerId: string, tokens: number): void {
  store.decrementQuota(providerId, Math.max(0, tokens));
}

/** 安全边际判定（共享规则：余量 − 预计单次消耗 < 边际值 → 降位/拦截） */
export function underSafetyMargin(q: QuotaEntry, estimatedTokens: number): boolean {
  if (q.remainingTokens === null) return false;
  return q.remainingTokens - estimatedTokens < q.safetyMarginTokens;
}

/** 余量因子 0..1（null → 1.0 不受限） */
export function quotaFactor(q: QuotaEntry | null): number {
  if (!q || q.remainingTokens === null) return 1;
  if (q.grantedTokens <= 0) return 1;
  return Math.min(1, Math.max(0, q.remainingTokens / q.grantedTokens));
}

/** 额度耗尽判定（仅余量归零；安全边际降位语义由 guard 处理，避免混淆耗尽与拦截） */
export function isExhausted(q: QuotaEntry, _estimatedTokens: number): boolean {
  if (q.remainingTokens === null) return false;
  return q.remainingTokens <= 0;
}

/** 台账过期判定（方舟 30 天包 / 百炼 90 天） */
export function isExpired(q: QuotaEntry): boolean {
  if (!q.expiresAt) return false;
  const today = new Date().toISOString().slice(0, 10);
  return today > q.expiresAt;
}

/** 每日刷新边界是否已过（对 daily 节奏，比较 HH:mm） */
export function refreshBoundaryPassed(q: QuotaEntry, now = new Date()): boolean {
  if (q.refreshCadence !== 'daily') return false;
  const last = new Date(q.lastCalibratedAt);
  const [hh, mm] = q.dailyRefreshTime.split(':').map(Number);
  const boundary = new Date(now);
  boundary.setHours(hh || 0, mm || 0, 0, 0);
  // 上次校准发生在今日边界之前，且当前已过边界 → 需要校准
  return last < boundary && now >= boundary;
}

/**
 * 每日校准（借鉴 Token 羊毛党每日复核机制）：
 * - daily 节奏且边界已过 → 余量重置为 granted（方舟每日滚动），耗尽源自动复活
 * - none 节奏且过期 → 置耗尽/停用并记录事件
 * - 校准不阻塞在途请求（同步快速操作）
 */
export function calibrateProvider(store: Store, provider: Provider, q: QuotaEntry): { changed: boolean; note: string } {
  const now = Date.now();
  const next: QuotaEntry = { ...q, lastCalibratedAt: now };

  if (isExpired(q) && q.refreshCadence === 'none') {
    if (provider.state !== 'disabled') {
      store.updateProviderState(provider.id, 'exhausted', '免费额度已过期（新人包有效期）');
      store.insertEvent({
        ts: now, kind: 'exhausted', providerId: provider.id,
        fromProvider: provider.id, toProvider: null, reasonCode: null,
        switchMs: null, detail: `额度有效期已过（expires_at=${q.expiresAt}），源置耗尽`,
      });
      return { changed: true, note: 'expired→exhausted' };
    }
    next.lastCalibratedAt = now;
    store.upsertQuota(next);
    return { changed: false, note: 'expired-disabled' };
  }

  if (q.refreshCadence === 'daily' && refreshBoundaryPassed(q)) {
    const wasExhausted = provider.state === 'exhausted';
    // 不限额源（remaining=null）无 granted 口径，重置会误写 0 → 保持 null 语义（曾致 5 源误判 exhausted）
    if (q.remainingTokens === null) {
      store.upsertQuota(next);
      return { changed: false, note: 'daily-refresh-unlimited' };
    }
    next.remainingTokens = q.grantedTokens;
    store.upsertQuota(next);
    if (wasExhausted) {
      store.updateProviderState(provider.id, 'available', '每日刷新自动复活');
      store.insertEvent({
        ts: now, kind: 'state_change', providerId: provider.id,
        fromProvider: provider.id, toProvider: null, reasonCode: null,
        switchMs: null, detail: `每日校准：额度刷新为 ${q.grantedTokens} tokens，耗尽源复活`,
      });
    }
    return { changed: true, note: wasExhausted ? 'daily-refresh+revive' : 'daily-refresh' };
  }

  store.upsertQuota(next);
  return { changed: false, note: 'no-op' };
}

/** 全量校准（每日定时 / 手动触发） */
export function calibrateAll(store: Store, providers: Provider[]): Array<{ providerId: string; note: string; changed: boolean }> {
  const results: Array<{ providerId: string; note: string; changed: boolean }> = [];
  for (const p of providers) {
    const q = store.getQuota(p.id);
    if (!q) continue;
    const r = calibrateProvider(store, p, q);
    results.push({ providerId: p.id, note: r.note, changed: r.changed });
    if (r.changed) {
      store.insertEvent({
        ts: Date.now(), kind: 'calibrate', providerId: p.id,
        fromProvider: null, toProvider: null, reasonCode: null,
        switchMs: null, detail: `每日校准：${r.note}`,
      });
    }
  }
  return results;
}
