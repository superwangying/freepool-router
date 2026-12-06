/**
 * 第三方平台接入明细元数据（面板「频道」Tab 数据源）。
 * 口径来源：《使用说明文档.md》第九节（2026-12-06 全源实测·核验更新）。
 * 静态口径（免费额度/限流/依据）在此维护；实时数据（接入状态/模型别名/台账余量）由 /admin/state 合并。
 */
export interface PlatformMeta {
  type: string;      // ProviderType 标识（与接入表单 value 一致）
  name: string;      // 平台显示名
  scope: string;     // 免费口径
  quota: string;     // 免费额度
  rpm: string;       // 频率限制 RPM
  tpm: string;       // TPM
  conc: string;      // 并发
  basis: string;     // 口径依据（官方 / 实测 / 保守值）
  note?: string;     // 备注（存疑/限时/变更提示）
}

export const PLATFORM_META: PlatformMeta[] = [
  {
    type: 'openrouter', name: 'OpenRouter',
    scope: '50 次/日 ≈ 200K tokens/日；失败请求也计入每日额度',
    quota: '50 次/日（充值 $10 信用后升 1000 次/日）',
    rpm: '20 次/分（官方）', tpm: '未公布（本地 30K 保守值）', conc: '未公布',
    basis: '官方定价页',
  },
  {
    type: 'kenari', name: 'Kenari 免费池',
    scope: '仅 :free 款免费，实测不限额',
    quota: '未公布（实测不限额）',
    rpm: '20 次/分（保守值）', tpm: '30K（保守值）', conc: '未公布',
    basis: '实测+保守配置',
  },
  {
    type: 'agnes', name: 'Agnes AI',
    scope: '口径未确认，本地计数 + 402 兜底',
    quota: '未公布（实测可用）',
    rpm: '60 次/分（保守值）', tpm: '30K（保守值）', conc: '未公布',
    basis: '实测+保守配置',
  },
  {
    type: 'nvidia', name: 'NVIDIA NIM',
    scope: '免费原型额度（评估规模约 1000 credits），按 token 不计费',
    quota: '约 1000 credits 级原型额度',
    rpm: '40 次/分（官方 FAQ）', tpm: '未公布（本地 50K 保守值）', conc: '未公布',
    basis: '官方 FAQ/论坛',
  },
  {
    type: 'siliconflow', name: '硅基流动',
    scope: '价目表免费 3 款 + qwen 2 款历史口径，免费款不限量',
    quota: '免费款不限量（永久免费）',
    rpm: '1000 次/分（官方）', tpm: '50,000（官方）', conc: '未公布',
    basis: '官方限速文档',
  },
  {
    type: 'amd', name: 'AMD Radeon 开发者',
    scope: '开发者计划赠送额度（usage 带 cost>0），本地计数 + 402 兜底',
    quota: '赠送额度（按 token 不计费）',
    rpm: '60 次/分（保守值）', tpm: '30K（保守值）', conc: '未公布',
    basis: '实测+保守配置',
  },
  {
    type: 'modelscope', name: '魔搭 ModelScope',
    scope: '2000 次/日总量，单款 ≤500 次/日 ≈ 8M tokens/日',
    quota: '2000 次/日（单款 ≤500 次/日）',
    rpm: '60 次/分（保守值；官方按平台负载动态限流）', tpm: '50K（保守值）', conc: '动态限流，保证正常单并发（官方）',
    basis: '官方限制页+第三方口径',
  },
  {
    type: 'sensenova', name: '商汤日日新 Token Plan',
    scope: '1500 次 / 5 小时 ≈ 28.8M tokens/日',
    quota: '1500 次 / 5 小时',
    rpm: '端点级共享池限流（429 波动常态，自动换源兜底）', tpm: '同左，端点级', conc: '未公布',
    basis: '官方口径+实测',
  },
  {
    type: 'stepfun', name: '阶跃星辰 StepFun',
    scope: '新人 15 天试用额度按款计费（免费口径未确认），402 红线兜底',
    quota: '新人 15 天试用额度',
    rpm: '10 次/分（保守值）', tpm: '30K（保守值）', conc: '未公布',
    basis: '实测+保守配置',
    note: '2026-12-04 新增接入',
  },
  {
    type: 'opencode', name: 'OpenCode Zen',
    scope: '账号级免费日限额（数额未公布）；台账按 100K tokens/日、08:00 刷新',
    quota: '账号级免费日限额（未公布）',
    rpm: '10 次/分（保守值）', tpm: '20K（保守值）', conc: '未公布',
    basis: '实测+保守配置',
    note: '⚠️ 重置周期实测存疑：2026-12-06 距接入已过 2 个 UTC 0 点仍耗尽；额度恢复前 auto 不路由到该源',
  },
  {
    type: 'qiniu', name: '七牛云 AI 推理',
    scope: '限时免费活动款 conatus-free：认证用户每日 1 亿 token，仅耗活动额度不扣余额',
    quota: '每日 1 亿 token（活动期内）',
    rpm: '6 次/分（保守值；平台全局限流波动大）', tpm: '50K（保守值）', conc: '未公布',
    basis: '官方活动页+实测',
    note: '活动期 2026-10-24 ~ 2026-12-31，到期自动失效',
  },
  {
    type: 'zhipu', name: '智谱 BigModel',
    scope: 'flash 系列官方免费款（glm-4.7 / 4.5 / 4-flash + 4.6v-flash）；无 token 台账概念',
    quota: '不限额（官方免费款）',
    rpm: '60 次/分（保守值）', tpm: '100K（保守值）', conc: '未公布',
    basis: '官方定价+实测',
    note: 'glm-5.3 系列已转付费不收；1305 容量限流波动常态自动换源',
  },
  {
    type: 'ark', name: '火山方舟',
    scope: '暂无实测口径（未接入）',
    quota: '—', rpm: '—', tpm: '—', conc: '—',
    basis: '—',
    note: '支持接入，口径待实测后补录',
  },
  {
    type: 'bailian', name: '阿里云百炼',
    scope: '暂无实测口径（未接入）',
    quota: '—', rpm: '—', tpm: '—', conc: '—',
    basis: '—',
    note: '支持接入（新人包类一次性额度），口径待实测后补录',
  },
  {
    type: 'mock', name: 'Mock 仿真源',
    scope: '本地仿真，仅开发测试用',
    quota: '—', rpm: '—', tpm: '—', conc: '—',
    basis: '—',
    note: '不参与真实额度与路由验收',
  },
];
