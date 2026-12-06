/**
 * 适配器注册表
 */
import type { ProviderAdapter, } from './adapter.js';
import type { ProviderType } from '../types.js';
import { arkAdapter } from './ark.js';
import { bailianAdapter } from './bailian.js';
import { zhipuAdapter } from './zhipu.js';
import { siliconflowAdapter } from './siliconflow.js';
import { openrouterAdapter } from './openrouter.js';
import { kenariAdapter } from './kenari.js';
import { agnesAdapter } from './agnes.js';
import { nvidiaAdapter } from './nvidia.js';
import { amdAdapter } from './amd.js';
import { modelscopeAdapter } from './modelscope.js';
import { sensenovaAdapter } from './sensenova.js';
import { opencodeAdapter } from './opencode.js';
import { stepfunAdapter } from './stepfun.js';
import { qiniuAdapter } from './qiniu.js';
import { mockAdapter } from './mock.js';

const registry = new Map<ProviderType, ProviderAdapter>([
  ['ark', arkAdapter],
  ['bailian', bailianAdapter],
  ['zhipu', zhipuAdapter],
  ['siliconflow', siliconflowAdapter],
  ['openrouter', openrouterAdapter],
  ['kenari', kenariAdapter],
  ['agnes', agnesAdapter],
  ['nvidia', nvidiaAdapter],
  ['amd', amdAdapter],
  ['modelscope', modelscopeAdapter],
  ['sensenova', sensenovaAdapter],
  ['opencode', opencodeAdapter],
  ['stepfun', stepfunAdapter],
  ['qiniu', qiniuAdapter],
  ['mock', mockAdapter],
]);

export function getAdapter(type: ProviderType): ProviderAdapter {
  const a = registry.get(type);
  if (!a) throw new Error(`未知平台类型: ${type}`);
  return a;
}

export function listAdapters(): ProviderAdapter[] {
  return [...registry.values()];
}
