/**
 * 质量分级模型目录（FR-02）：内置官方口径分级，与各源实际清单求交生成"可路由池"。
 * T1 优质参与择优；T2 仅作替补链末端与兜底；黑名单默认不进入路由。
 */
import type { Tier, ProviderType } from '../types.js';
import { listAdapters } from '../providers/registry.js';

export interface CatalogEntry {
  modelCode: string;
  alias: string;
  tier: Tier;
}

/** 全平台内置目录：以各适配器静态免费口径为准 */
export function builtinCatalog(): CatalogEntry[] {
  return listAdapters().flatMap((a) =>
    a.staticFreeModels.map((m) => ({ modelCode: m.modelCode, alias: m.alias, tier: m.tier })),
  );
}

/** 黑名单模式片段（质量明显落后/已废弃的模型，默认不启用） */
const BLACKLIST_PATTERNS: RegExp[] = [
  /glm-3/i,
  /qwen-v1/i,
  /chatglm3/i,
];

export function tierForModel(providerType: ProviderType, modelCode: string): Tier {
  if (BLACKLIST_PATTERNS.some((re) => re.test(modelCode))) return 'blacklist';
  const adapter = listAdapters().find((a) => a.type === providerType);
  const hit = adapter?.staticFreeModels.find((m) => m.modelCode === modelCode);
  return hit?.tier ?? 'T2'; // 未收录模型默认 T2 观察位
}

export interface RoutableCandidate {
  providerId: string;
  providerName: string;
  alias: string;
  modelCode: string;
  tier: Tier;
}

/** 目录与各源可用模型求交：源无任何 T1/T2 → 提示"无合格免费模型"不参与路由（FR-02 异常） */
export function evaluateSourceQualification(models: Array<{ tier: Tier; enabled: boolean }>): { qualified: boolean; t1: number; t2: number } {
  const t1 = models.filter((m) => m.tier === 'T1' && m.enabled).length;
  const t2 = models.filter((m) => m.tier === 'T2' && m.enabled).length;
  return { qualified: t1 + t2 > 0, t1, t2 };
}
