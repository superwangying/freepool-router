/**
 * 健康度（共享规则唯一权威定义）：
 * EWMA 首字节延迟 × 近 24h 成功率加权；无样本新源中性初值，前 N 次请求降权观察。
 */
import type { Store } from '../store/db.js';
import type { HealthRecord } from '../types.js';

const TTFT_ALPHA = 0.3;      // EWMA 平滑系数
const SUCCESS_ALPHA = 0.2;   // 成功率 EWMA 平滑系数
export const PROBATION_REQUESTS = 5;   // 新源观察期请求数
const PROBATION_PENALTY = 0.5;         // 观察期降权系数
const TTFT_NEUTRAL_MS = 3000;          // 无样本中性初值

/** 惰性初始化健康记录：中性初值 */
export function ensureHealth(store: Store, providerId: string): HealthRecord {
  const existing = store.getHealth(providerId);
  if (existing) return existing;
  const h: HealthRecord = {
    providerId,
    ewmaTtftMs: null,
    successCount24h: 0,
    failCount24h: 0,
    probationRemaining: PROBATION_REQUESTS,
    updatedAt: Date.now(),
  };
  store.upsertHealth(h);
  return h;
}

/** 每次调用回写样本（FR-03 状态变化） */
export function recordSample(store: Store, providerId: string, ttftMs: number | null, ok: boolean): void {
  const h = ensureHealth(store, providerId);
  const next: HealthRecord = {
    providerId,
    ewmaTtftMs: ttftMs === null
      ? h.ewmaTtftMs
      : h.ewmaTtftMs === null
        ? ttftMs
        : h.ewmaTtftMs * (1 - TTFT_ALPHA) + ttftMs * TTFT_ALPHA,
    successCount24h: h.successCount24h + (ok ? 1 : 0),
    failCount24h: h.failCount24h + (ok ? 0 : 1),
    probationRemaining: Math.max(0, h.probationRemaining - 1),
    updatedAt: Date.now(),
  };
  store.upsertHealth(next);
}

/** 成功率估计（EWMA 语义的窗口近似） */
function successRate(h: HealthRecord): number {
  const total = h.successCount24h + h.failCount24h;
  if (total === 0) return 0.5; // 中性
  return h.successCount24h / total;
}

/**
 * 健康分 0..1（无样本 → 中性 0.5；观察期降权）
 * 速度分：TTFT 越低越好（1s 内满分，30s+ 趋零）
 */
export function healthScore(store: Store, providerId: string): number {
  const h = ensureHealth(store, providerId);
  const ttft = h.ewmaTtftMs ?? TTFT_NEUTRAL_MS;
  const speed = Math.max(0, 1 - Math.log10(Math.max(ttft, 100) / 100) / Math.log10(300)); // 100ms=1, 30s≈0
  const score = speed * 0.5 + successRate(h) * 0.5;
  const probationFactor = h.probationRemaining > 0 ? PROBATION_PENALTY : 1;
  return score * probationFactor;
}
