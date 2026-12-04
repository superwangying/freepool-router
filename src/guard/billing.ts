/**
 * 防扣费保护（FR-06，资金安全红线）：
 * ① 台账判定预计 token 超出剩余免费额度 → 本地拦截，不向该源发起调用；
 * ② 百炼类"用完即停"未开启的平台 → freeOnlyMode 强制拦截；
 * ③ 计费类 4xx → 源转停用待人工确认。
 */
import type { ChatRequest, Provider, QuotaEntry } from '../types.js';

/** 预估单次消耗 tokens（粗估：消息体字符 /3 + 输出上限；够保守即可，宁拦勿放） */
export function estimateTokens(req: ChatRequest): number {
  let chars = 0;
  for (const m of req.messages ?? []) {
    chars += typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content ?? '').length;
  }
  const prompt = Math.ceil(chars / 3);
  const completion = typeof req.max_tokens === 'number' && req.max_tokens > 0 ? req.max_tokens : 1024;
  return prompt + completion;
}

export interface BillingGuardResult {
  allowed: boolean;
  reason: string | null;
}

/** 闸门判定：是否允许向该源发起调用 */
export function guardCall(provider: Provider, quota: QuotaEntry | null, estimatedTokens: number): BillingGuardResult {
  // FR-06① 仅免费模式：本地台账强制拦截
  if (provider.freeOnlyMode && quota && quota.remainingTokens !== null) {
    if (quota.remainingTokens <= 0) {
      return { allowed: false, reason: '免费额度已耗尽（本地台账）' };
    }
    if (quota.remainingTokens - estimatedTokens < quota.safetyMarginTokens) {
      return {
        allowed: false,
        reason: `预计消耗 ${estimatedTokens} 超出安全边际（余量 ${quota.remainingTokens}，边际 ${quota.safetyMarginTokens}）`,
      };
    }
  }
  return { allowed: true, reason: null };
}

/** 计费类错误码特征（各家"额度外调用"返回） */
const BILLING_CODE_PATTERNS = [
  /arrearage/i,           // 百灵欠费
  /insufficient.?quota/i,
  /quota.?exceeded/i,
  /quota.?exhaust/i,
  /billing/i,
  /欠费/,
  /余额不足/,
  /费用/,
  /Arrearage/,
  /AllocationQuota/i,
];

/** FR-06③：判定 4xx 是否计费类（错误码/文案特征） */
export function isBillingError(status: number, bodyText: string): boolean {
  if (status === 402) return true;
  if (status < 400 || status >= 500) return false;
  return BILLING_CODE_PATTERNS.some((re) => re.test(bodyText));
}
