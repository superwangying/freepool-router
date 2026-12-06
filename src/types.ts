/**
 * FreePool Router — 共享领域类型
 * 对齐 PRD §3.4 核心对象与状态机
 */

/** 平台类型 */
export type ProviderType = 'ark' | 'bailian' | 'zhipu' | 'siliconflow' | 'openrouter' | 'kenari' | 'agnes' | 'nvidia' | 'amd' | 'modelscope' | 'sensenova' | 'opencode' | 'stepfun' | 'qiniu' | 'mock';

/** 免费源状态机（PRD §3.4）
 *  available ↔ cooling（切换后按平台限速参数冷却）
 *  available → exhausted（台账判定额度不足）→ 次日校准后 available
 *  任意 → disabled（用户手动 / 密钥失效 / 计费类异常，FR-06③）
 *  任意 → pending_calibration（平台接口不可达，不阻塞其他源）
 */
export type ProviderState =
  | 'available'
  | 'cooling'
  | 'exhausted'
  | 'disabled'
  | 'pending_calibration';

/** 质量层级（FR-02）：T1 优质 / T2 均衡兜底 / blacklist 黑名单不参与路由 */
export type Tier = 'T1' | 'T2' | 'blacklist';

/** 路由请求结果状态（PRD §3.4 RouteCall） */
export type RouteOutcome =
  | 'primary_success'   // 主选成功，零切换
  | 'failover_success'  // 切换成功
  | 'chain_exhausted';  // 全链失败

/** 切换原因码（FR-04） */
export type FailoverReason =
  | 'connect_error'
  | 'http_429'
  | 'http_5xx'
  | 'http_4xx'             // 非计费类 4xx（如该源无此模型），转下一名
  | 'first_byte_timeout'
  | 'stream_interrupted'
  | 'billing_risk_blocked' // FR-06：预估超免费余量，本地拦截不发起调用
  | 'billing_error_4xx'    // FR-06③：计费类 4xx，源转停用
  | 'http_auth'            // P1：401/403 密钥无效（Key 池内先轮换，全池无效才切源）
  | 'hedge_cancel';        // P1 对冲替补：先出首字节者胜，败者主动取消（不计失败样本/不冷却）

/** 同渠道多 Key 状态（P1 Key 池，gpt-load 借鉴） */
export type ProviderKeyState = 'active' | 'cooling' | 'disabled';

/** Key 池条目：provider.apiKeyEnc 仍是主 Key；provider_keys 为可选扩展池（无记录时回退主 Key） */
export interface ProviderKeyRecord {
  id: string;
  providerId: string;
  keyEnc: string;          // AES-256-GCM 密文
  state: ProviderKeyState;
  stateReason: string;
  coolingUntil: number | null;
  lastUsedAt: number;      // 轮询排序依据（最久未用优先）
  createdAt: number;
  updatedAt: number;
}

/** 免费源 */
export interface Provider {
  id: string;
  type: ProviderType;
  name: string;
  baseUrl: string;
  apiKeyEnc: string;          // AES-256-GCM 密文（store 层解密）
  state: ProviderState;
  stateReason: string;
  /** 平台限速参数（接入即内置，PRD FR-01③） */
  rpmLimit: number;
  tpmLimit: number;
  /** 冷却时长 ms（按平台限速参数，FR-04③） */
  cooldownMs: number;
  /** 首字节超时 ms（FR-04，阈值按源配置；PRD 标注 TBD 待实测，此处给保守默认） */
  firstByteTimeoutMs: number;
  /** FR-06：仅免费模式（本地台账强制拦截），百炼类默认 true */
  freeOnlyMode: boolean;
  coolingUntil: number | null;
  createdAt: number;
  updatedAt: number;
}

/** 池中模型 */
export interface PoolModel {
  id: string;
  providerId: string;
  alias: string;      // 统一模型名（别名）
  modelCode: string;  // 目标平台真实 model code
  tier: Tier;
  enabled: boolean;
}

/** 免费额度台账条目（FR-05 三元属性：余量 / 刷新节奏 / 有效期） */
export interface QuotaEntry {
  providerId: string;
  /** 余量 tokens（null = 无接口口径，本地计数估算） */
  remainingTokens: number | null;
  /** 初始/校准额度 */
  grantedTokens: number;
  /** 刷新节奏：daily=每日滚动（方舟）、none=一次性额度（百炼新人包）、activity=活动限时（智谱） */
  refreshCadence: 'daily' | 'none' | 'activity';
  /** 每日刷新边界时刻 "HH:mm"（refreshCadence=daily 时生效） */
  dailyRefreshTime: string;
  /** 有效期（ISO 日期），null=永久免费 */
  expiresAt: string | null;
  /** FR-06 安全边际 tokens：余量 − 预估消耗 < 边际即降位 */
  safetyMarginTokens: number;
  /** 数据来源标注：platform=平台接口口径 / local_estimate=本地估算 */
  source: 'platform' | 'local_estimate';
  lastCalibratedAt: number;
}

/** 健康度（共享规则：EWMA 首字节延迟 × 近 24h 成功率加权） */
export interface HealthRecord {
  providerId: string;
  ewmaTtftMs: number | null;   // null = 无样本，中性初值
  successCount24h: number;
  failCount24h: number;
  /** 新源观察期剩余请求数（前 N 次降权观察） */
  probationRemaining: number;
  updatedAt: number;
}

/** 切换/拦截事件（面板事件流 + FR-06 计数） */
export interface RouterEvent {
  id?: number;
  ts: number;
  kind: 'switch' | 'block' | 'exhausted' | 'calibrate' | 'state_change' | 'error';
  providerId: string | null;
  fromProvider: string | null;
  toProvider: string | null;
  reasonCode: FailoverReason | null;
  switchMs: number | null;
  detail: string;
}

/** 单次路由请求上下文（FR-03 选中链写入请求上下文） */
export interface RouteChainEntry {
  providerId: string;
  alias: string;
  modelCode: string;
  score: number;
}

/** 上游聊天调用参数（OpenAI 兼容子集） */
export interface ChatRequest {
  model: string;
  messages: Array<{ role: string; content: unknown }>;
  stream?: boolean;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  [k: string]: unknown;
}
