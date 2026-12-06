# FreePool Router 交接文档

> 更新：2026-12-04 · 用途：新窗口/新机器续接开发的唯一入口文档。配套记忆库：`c:\Users\18344\.trae-cn\memory\projects\-d-download-freerouter--p2-429fa0df0c5472f1638a\project_memory.md`（含踩坑记录，勿重犯）。
> **GitHub 同步**：私有仓库 `freepool-router`（远程地址见 §0），代码/测试/文档已推送；**`data/`（含 master.key、localKey、加密密钥库与台账）只进本机压缩包，绝不进 GitHub**。

## 0. GitHub 与跨机交接（2026-12-04 新增）

- **远程仓库**：GitHub 私有仓库 `https://github.com/superwangying/freepool-router`（分支 main），内容 = 全部源码（src/）+ 测试（test/）+ 文档（HANDOFF.md、使用说明文档.md、freepool-router-prd.html）+ package.json/tsconfig.json；`.gitignore` 排除 `node_modules/`、`dist/`、`data/`、`.screenshots/`、`*.zip`。**推送时 git 需走系统代理**：`git -c http.proxy=http://127.0.0.1:3067 push`（家里机按实际代理调整）。
- **本机压缩包**：`freerouter-handoff-20261204.zip`（项目根目录）= **全量快照（含 data/ 与 node_modules/）**，公司→家里机离线交接用，与 GitHub 内容一致且多出运行时数据。
- **家里机开工步骤**：
  1. 解压 zip 到任意目录（或 `git clone` + 手工补 `data/`——**没有 data/ 的 master.key，已落库密钥无法解密**，因此家里机务必用 zip 恢复 data/）。
  2. Node ≥23.4（无 ServBay 直接装官方包即可；`npm scripts` 已备好）：`npm install`（zip 内已含 node_modules，可跳过；网络不行就 `$env:npm_config_registry='https://registry.npmmirror.com'`）。
  3. `npm run build` → `npm run test`（基线 **56/56**）→ `npm start`（端口 8787，面板 http://127.0.0.1:8787/）。
  4. Windows ESM file:/// 前缀、PowerShell 5 引号坑等踩坑记录见 §7 与 project_memory.md，家里机同样适用。

## 0.1 迭代汇总（全量时间线）

| 阶段 | 内容 | 状态 |
|---|---|---|
| P0 主体 | 四源适配器（ark/bailian/zhipu/siliconflow + mock）、AES-256-GCM 密钥库、质量分级目录（T1/T2/黑名单）、额度台账+每日校准+耗尽复活、EWMA 健康度、择优路由+替补链、429/5xx/超时/流中断快速切换（唯一源指数退避）、FR-06 防扣费闸门、/v1 端点（流式+非流式）、/admin API、极简面板 | ✅ 完成 |
| P1-1 | 对冲式并发替补 executeHedged（DEFAULT_HEDGE_MS=2000，结算队列+notify 模式） | ✅ 完成 |
| P1-2 | Key 池（provider_keys 表，LRU+冷却惰性恢复，429→Key 冷却 / 401/403→停用，同源轮换；POST/DELETE /admin/providers/:id/keys） | ✅ 完成 |
| P1-3 | OpenRouter 兜底源适配器 | ✅ 完成 |
| P1-4 | 面板双 tab（池状态/额度雷达） | ✅ 完成 |
| 真实源校准 | 10 个真实源接入落库（OpenRouter/Kenari/Agnes/NVIDIA/硅基流动/AMD/魔搭/商汤/OpenCode Zen/StepFun，见 §2 明细；HuggingFace 网络封锁、智谱 key 无额度、Modal 非推理平台未接入） | ✅ 完成 |
| 七牛云接入 | 2026-12-06 第 11 个真实源：qiniu/conatus-free（限时免费活动至 12-31，每日 1 亿 token 不扣余额），pv_7635e0d5，见 §2/§6 | ✅ 完成 |
| 智谱接入 | 2026-12-06 第 12 个真实源：新 key 有效，flash 系列免费款 4 款落库，pv_e2cb1f86，见 §2/§6 | ✅ 完成 |
| 测试基线 | 7 文件 56 用例（单测 + mockUpstream 仿真 + e2e）全过 | ✅ 56/56 |
| 文档 | 《使用说明文档.md》（第三方接入大白话）+ 本交接文档 | ✅ 完成 |
| P1-5 宿主插件壳 | 待宿主形态确认 | ⏸ pending |
| OpenCode Zen 补实测 | 等每日 08:00 额度重置复活后补测 9 款 TTFT（定时任务每日 08:15 自动跑） | ⏳ 进行中 |

## 1. 项目一句话

免费 LLM 路由器：单进程 Node 23 + TS、**零运行时依赖**（node:sqlite / node:crypto / 原生 fetch）。多免费源聚合成一个 OpenAI 兼容端点，质量分级择优路由 + 快速替补 + 对冲赛跑 + Key 池轮询 + 防扣费红线。PRD：项目根目录 `freepool-router-prd.html`（FR-01~08 全部实现，P0+P1 完成并通过真实 Key 校准）。

## 2. 当前运行状态（生产实例）

- **服务**：`node dist\index.js` 后台运行中，仅绑定 127.0.0.1
- **端点**：`http://127.0.0.1:8787/v1`（chat/completions 流式+非流式、models）；面板 `http://127.0.0.1:8787/`
- **统一密钥**：见 `data/config.json` 的 `localKey` 字段（宿主接入：baseURL=端点，apiKey=统一密钥）
- **数据**：`data/freepool.db`（SQLite）+ AES-256-GCM 加密的 Key
- **已接入真实源 10 个**（密钥已加密落库，明文不入库不入文档）：

| 源 | providerId | 目录口径 |
|---|---|---|
| OpenRouter | pv_7df63fc4 | 4 款 :free（ernie-5.5-flash / nemotron-lightning / gemma-4-31b / nemotron-super-vl），50 次/日折算 200K tokens daily |
| Kenari | pv_efec9ccc | 4 款 :free（glm-4-7-flash 等）；非 :free 款 402 付费不可用；firstByteTimeout=60s |
| Agnes AI | pv_0fc18cf8 | 4 款 chat（2.5/3.0 flash/pro）；免费口径未确认，本地计数+402 红线兜底 |
| NVIDIA NIM | pv_1a057526 | 6 款 chat（minimax-m3.1-flash / nemotron-lightning / glm-5.3-flash / gemma-3-12b / kimi-k3.1-pro / step-5）；本地计数 |
| 硅基流动 | pv_c163cd8e | 5 款（qwen3-8b / qwen2.5-7b / glm-z1-9b / hunyuan-mt-7b / xing4.0-29b）；价目表确认免费 3 款 + qwen 2 款历史口径（见校准实录）；旧内置 glm-4-9b-chat、R1-Distill-Qwen-7B 已下架 |
| AMD Radeon | pv_0413c118 | 5 款快 chat（qwen3.8-flash-next / deepseek-v4.1-flash / qwen3.8-27b / hy4-flash / glm-5.3-flash）；usage 带 cost>0（开发者计划计费），本地计数+402 兜底；Clef/d3 系是 /v1/systemone 模型不收；慢款（MiMo 50s / Gemma 58s / DeepSeek-V4-Flash 123s）不收 |
| 魔搭 ModelScope | pv_20488770 | 7 款实测可用 chat（deepseek-v4.1-flash-1017 / qwen3.8-27b / qwen3.8-flash-next / qwen3.5-27b / glm-5.2 / glm-4.7-flash / judger-32b）；口径 2000 次/日折算 8M tokens daily；流式 TTFT 0.48-0.5s |
| 商汤日日新 | pv_3ab34181 | 5 款（sensenova-6.8-flash-lite / kimi-k3 / sensenova-6.8-flash / deepseek-flash / glm-5.3）；端点 https://token.sensenova.cn/v1；口径 1500 次/5h 折算 28.8M tokens daily；u1.6-lite 持续 400 不收；glm-5.3/deepseek-flash 429 共享池波动常态 |
| OpenCode Zen | pv_78cb5c30 | 9 款官方 Free chat（big-pickle / deepseek-v4.1-flash-free / mimo-v2.6-flash-free / nemotron-3.5-lightning-free / nemotron-3.5-super-vl-free / hy4-flash-free / iceman-free / flint-40b-free / seaglass-alpha-free），alias 后缀 -zen；**免费额度为账号级日限额（数额未公布），耗尽 429 FreeUsageLimitError，每日 UTC 00:00（北京 08:00）重置** → 台账 local_estimate 100K tokens/日 daily 08:00 刷新；2026-12-04 接入时额度已耗尽，源置 exhausted 待重置复活，**chat 200/TTFT 实测待补**；jev-1.13-free/muse-ember-1.0 地区封锁不收 |
| 阶跃星辰 StepFun | pv_52611ac3 | 2 款实测文本可用（step-audio-2-mini TTFT 0.47-0.61s / stepaudio-3-chat-preview TTFT 0.61-1.13s），alias 后缀 -st；**双 Key 池**（主 key + 第二枚 pk_****已脱敏）；新人 15 天试用额度按款计费、3.5/3.7-flash、step-5 等全 402 不收，step-gui/stepaudio-3-chat 200 但空文本（非文本模态）不收；免费口径未确认 → remaining=null 本地计数 + 402 红线 |
| 七牛云 AI 推理 | pv_7635e0d5 | 1 款 qiniu/conatus-free（alias conatus-free-qn）；**限时免费活动至 2026-12-31**（到期 isExpired 自动置耗尽），认证用户每日 1 亿 token，仅耗活动额度**不扣余额**；429 free_campaign_global_limit 为全平台拥堵波动（间歇性，20-35s 间隔重试可过），流式 TTFT 221~354ms；台账 local_estimate 10M tokens/日 00:00 刷新；glm-4.5-air-free（06-25 下架）/kimi-k3-free（10-27 下架）/nemotron-3-ultra-free（持续 502）不收 |
| 智谱 BigModel | pv_e2cb1f86 | 4 款免费 flash（glm-4.7-flash / glm-4.5-flash / glm-4-flash / glm-4.6v-flash，无后缀 alias）；流式 TTFT 360~387ms；**glm-5.3-flash / glm-5.3-flashx 已转付费**（429 code 1113 余额不足，PRD 旧假设失效）不收；1305 容量限流波动常态（冷却+重试兜底）；**/models 只含 13 款付费新系列、不含免费 flash 款** → fetchModels 返回 null 走静态目录；flash 系列官方免费 → remaining=null 本地计数 + 402/1113 红线 |

- Mock 源测试均走临时 db；真实源端到端已验证（SF 715ms / AMD 955ms / 魔搭 997ms / 商汤 2.6s / auto 均走通）

## 3. 架构速查（src/）

| 文件 | 职责 |
|---|---|
| `types.ts` | 全部类型；ProviderType 13 种（ark/bailian/zhipu/siliconflow/openrouter/kenari/agnes/nvidia/amd/modelscope/sensenova/opencode/stepfun + mock） |
| `secret/crypto.ts` | AES-256-GCM 加解密（dataDir 派生密钥） |
| `store/db.ts` | SQLite 7 表（providers/models/quota/health/usage/events/provider_keys）；pickProviderKey LRU 轮询+冷却惰性恢复；decrementQuota 对 remaining=null 不扣（不限额语义） |
| `providers/adapter.ts` | ProviderAdapter 接口 + openaiChat（含 extraHeaders）/tryFetchModelList/validateOpenAIKey；各平台 adapter 一个文件（registry.ts 注册） |
| `catalog/tiers.ts` | 质量分级目录（T1 主选/T2 链尾/黑名单），目录权威，与各源 /models 求交 |
| `ledger/quota.ts` | 免费额度台账（余量/刷新节奏/有效期三元组）+ calibrateAll 每日校准 |
| `health/ewma.ts` | EWMA 健康分（观察期降权 0.5×前 5 次） |
| `guard/billing.ts` | FR-06 防扣费闸门 + isBillingError（402/Arrearage 类 → 源转停用） |
| `router/engine.ts` | buildChain 择优（T1 按分排前、T2 拼链尾）；recoverCooling 惰性恢复 |
| `router/failover.ts` | executeRoute = executeSequential（非流式/单源）+ executeHedged（流式对冲赛跑，DEFAULT_HEDGE_MS=2000，opts.hedgeMs 可关）；attemptWithKeys 同源 Key 轮换（429→Key 冷却、401/403→Key 停用） |
| `service/providerService.ts` | addProvider / pause / resume / freeOnly / addProviderKey |
| `http/server.ts` | /v1/*（鉴权+流式透传+usage 结算）+ /admin/*（含 POST/DELETE /admin/providers/:id/keys） |
| `http/panel.ts` | 面板单页：池状态/额度雷达双 tab；**内联 JS 禁止 \‘ 转义和嵌套引号，改完必须浏览器复验** |
| `index.ts` | 启动入口（默认 8787，data/config.json 存统一密钥） |

test/：7 个测试文件 56 用例 + `helpers/mockUpstream.ts`（场景 ok/429/401/500/slow/break-stream/empty-stream/billing；setKeyScenario 按 Key 尾部匹配）+ `helpers/seed.ts`（seedProvider 支持 keys 选项）。

## 4. 常用命令（PowerShell 5）

```powershell
# 构建（勿用 npx/tsc 直接命令，ServBay 环境特殊）
& D:\servbay\bin\node.cmd node_modules\typescript\bin\tsc

# 全量测试（当前基线 56/56）
& D:\servbay\bin\node.cmd node_modules\vitest\vitest.mjs run

# 启动服务
& D:\servbay\bin\node.cmd dist\index.js

# 端口被残留进程占用时（Windows 后台 shell 停止后 node 子进程可能残留）
Get-NetTCPConnection -LocalPort 8787 -State Listen | Select -ExpandProperty OwningProcess -Unique | % { Stop-Process -Id $_ -Force }
```

npm 装包需 `$env:npm_config_registry='https://registry.npmmirror.com'`；Node 的 npx.cmd/pnpm.cmd 已损坏不可用。Windows ESM import 绝对路径必须 `file:///d:/...` 前缀。

## 5. 待办（按优先级）

1. **OpenCode Zen 补实测（2026-12-06 家里机实测受阻）**：每日校准正常（08:00 后启动服务即复活，remaining=100K、state=available），但实测 9 款 free 款上游持续 `429 FreeUsageLimitError`（12-06 11:31，距接入已过 2 个 UTC 00:00）→ **每日 UTC 00:00 重置的假设口径与实测不符**，实际重置周期更长（周/月？未公布）或额度已被其他途径消耗。chat 200/TTFT 继续挂起，待额度真正恢复再补测；台账口径（local_estimate 100K/日 08:00 刷新）暂维持但标注存疑。探测脚本用完已删。
2. **五平台校准未接入项（截至 2026-12-06）**：①HuggingFace：网络封锁（连接级超时），需海外代理；②Modal：算力平台无托管推理端点，不可接入；③讯飞星火 MaaS（2026-12-06 探测）：base `https://maas-api.cn-huabei-1.xf-yun.com/v2`，鉴权 `Bearer AK:SK`（冒号原样拼接）实测 200，/models 仅 1 款 `xopqwen36v35b`（托管 Qwen3.6-35B），chat 403 code 11200「account lacks an active order / insufficient quota」——需在星火 MaaS 控制台领取免费资源包/下单后重试；旧款 lite/3.5/Ultra 在该端点 400 unsupported（非老 spark 端点）；④百度千帆 v2（2026-12-06 探测）：base `https://qianfan.baidubce.com/v2`，鉴权 `Bearer bce-v3/ALTAK-xxx/xxx` 实测 200，/models 29 款，18/19 文本款 chat 200、流式 TTFT 284~922ms、12 连发无 429；**但官方口径为付费平台**（免费渠道仅 OpenRouter `:free` 档，已接入），usage 无 cost 字段、无账单查询 API（全 404）→ 免费口径未确认，接入有真实扣费风险，**不落库**；若用户控制台确认有专属免费资源包可再评估；⑤OpenCode Zen：接入但免费额度重置口径存疑（见待办 1）。
2. **P1-5 宿主插件壳**：pending，依赖宿主形态确认，勿自行启动。
3. 质量分级目前全 T2（真实源质量未知）；待多源实测 TTFT/成功率积累后可把稳定款升 T1（改 `providers/*.ts` 的 tier + `catalog/tiers.ts`）。
4. **台账确认（等用户）**：①硅基流动 qwen3-8b / qwen2.5-7b-instruct 不在价目表，请用户在 SF 控制台账单确认无扣费，有则下架；②AMD 开发者账号赠送额度口径（金额/有效期）待确认，便于折算台账。
5. **商汤双 Key**：用户曾有 2 枚 sk- key（第二枚未留档），可再提供补录验证 P1-2 Key 池轮换。

## 6. 校准实录（防重复探测）

- OpenRouter：/models 433 款，:free 实际 10 款；免费 cost=0；容量波动 429 常态；TTFT 1.4-2.3s。内置旧款（deepseek-chat-v3-0324 等）已全部下架——**目录会过期，接入前必实测 /models**。
- Kenari：105 款，仅 :free 后缀免费；TTFT 2.8s~43s 波动（对冲策略价值实证）。
- Agnes：13 款；用户口径的 Agnes-2.0-Flash 已下架；chat 款 TTFT 0.8-5s。
- NVIDIA：30 款；用户口径的 minimax 2.7 已是 minimax-m3.1-flash；TTFT 1.6-12.1s。
- 硅基流动（2026-12-02）：/models 93 款（chat 60 款）。价目表 cloud-rd.siliconflow.cn/pricing 确认免费 chat 款：GLM-Z1-9B-0414 / Hunyuan-MT-7B / Xing4.0-29B / Xing4.1-Preview（后者 30s 慢未收）。实测 TTFT：qwen2.5-7b 1.6s / hunyuan-mt 2.3s / glm-z1-9b 8.2s / qwen3-8b 8.6s。**余额差额法不可行**：/v1/user/info 已废弃（410）、/user/balance 等 404；qwen3-8b / qwen2.5-7b-instruct 不在价目表，按历史免费口径收录——若用户控制台账单出现扣费须立即下架。
- AMD Radeon（2026-12-02）：base https://developer.amd.com.cn/radeon/api/v1（OpenAI 兼容），/models 15 款。chat 款 8 款实测 200；Clef/d3/d3-flash 是 /v1/systemone 专用模型（400 提示）非 chat。**usage 返回 cost>0（开发者计划按量计费，赠送额度类）**。实测 TTFT：qwen3.8-flash-next 0.95s / deepseek-v4.1-flash 1.0s / qwen3.8-27b 1.9s / hy4-flash 2.9s / glm-5.3-flash 5.3s；MiMo 50s / Gemma-4-31B 58s / DeepSeek-V4-Flash 123s 不收。/models 响应约 8s（慢）。
- 魔搭 ModelScope（2026-12-03）：base https://api-inference.modelscope.cn/v1，口径 2000 次/日。**前置：账号须完成邮箱验证**（未验证时调用 403，验证后即时生效；/models 不受 403 限制）。/models 39 款但大量款「has no provider supported」实不可用（V4-Flash-0731、V4.1-Flash 无 -1017 后缀、Step 系列、MiniMax-M3、LongCat-Flash-Lite、Nex-N2.5-mini、ERNIE-4.5 系列 401、Intern-S1-mini 401 token expired）——**必须逐款实测**。GLM-4.7-Flash 429 code 1305 容量波动常态（快速切换兜底）。实测 TTFT 流式 0.48-0.5s / 非流式 0.4-4.3s。响应结构标准 message.content（附带空 delta 字段勿误读）。
- 商汤日日新（2026-12-03）：**Token Plan 专用端点 https://token.sensenova.cn/v1**（OpenAI 兼容；旧 api.sensenova.cn/compatible-mode 已弃用，403 code 7 问题随新端点自然消失）。/models 6 款；**DeepSeek 确切 ID 是 deepseek-flash**（deepseek-v4.1-flash 会 403 permission_denied）。u1.6-lite 持续 400 engine not available 不收。**429 限流是端点级共享池（EndpointRPM/TPMExceeded）**，探测连续调用极易打爆 → 全链候选同时冷却会出现「可路由池为空」，冷却恢复后自愈，勿误判为池故障。实测 TTFT：6.8-flash-lite 2.4s / kimi-k3 3.0s / 6.8-flash 5.2s。
- 智谱 BigModel（2026-12-06 新 key 校准）：base `https://open.bigmodel.cn/api/paas/v4`（OpenAI 兼容）。免费款实测 200：glm-4.7-flash / glm-4.5-flash / glm-4-flash（流式 TTFT 360~387ms）；glm-4.6v-flash / glm-4-flash-250414 1305 容量限流（免费类波动常态）。**glm-5.3-flash / glm-5.3-flashx / glm-5.3-flashx-legal 已转付费**（429 code 1113「余额不足」，PRD 旧假设失效）——付费款混入目录会被 1113 卡住，FR-06 判定须覆盖 1113。/models（200，13 款）只含付费新系列不含免费 flash 款，**勿用平台清单求交**。
- 七牛云 AI 推理（2026-12-06）：base `https://api.qnaigc.com/v1`（OpenAI 兼容）。**chat 需 AI 大模型推理控制台专用 API Key**（账号 AK/SK 无效，全变体 401）；/models 不校验鉴权且含已下架款，仅作交集用。**conatus-free 活动款**（2026-10-24~12-31）认证用户每日 1 亿 token、不扣余额；429 free_campaign_global_limit 为全平台拥堵（间歇，重试可过）；流式 TTFT 221~354ms。glm-4.5-air-free 06-25 下架、kimi-k3-free 10-27 下架（**/models 仍返回，目录会过期再证**）、nemotron-3-ultra-free 持续 502。
- 网络注意：Node undici fetch 不读系统代理；国内域名（sensenova/modelscope）与海外域名（openrouter/zenmux/kenari）连通性可能分化——探测时先区分是网络问题还是平台问题。

## 7. 已修复的关键 bug（回归防重犯）

1. **header 非 ASCII**：响应头值必须 encodeURIComponent（X-Freepool-Provider）。
2. **panel 模板字面量**：内联 JS 禁 `\` 转义/嵌套引号；改后浏览器复验（曾抓到括号错配 SyntaxError）。
3. **admin/state 冷却恢复**：读路径前必须跑 recoverCooling。
4. **index.ts 首启**：写 config.json 前 mkdirSync(dataDir)（曾 ENOENT 崩溃）。
5. **非流式响应截断**：必须循环读完整 body（曾只读两块 → 「响应体非合法 JSON」）。
6. **decrementQuota**：remaining=null（不限额）不得参与扣减（曾把 Kenari/Agnes 误扣成 0 → exhausted）。
7. **对冲主循环**：不能用一次性 Promise.race（观察不到赛跑中新发射的候选），用结算队列+notify 模式。
8. **billing 判定优先于 403**：403 可能是 Arrearage 计费类，http_auth 判定必须放在 isBillingError 之后。
9. **每日校准不限额源**：remaining=null（不限额）的源 daily 刷新不得重置为 grantedTokens（granted=0 时会把 null 写成 0 → 5 源误判 exhausted）。修复于 quota.ts calibrateProvider（null → 跳过重置，note='daily-refresh-unlimited'），含回归测试；修复后需手工把误写 0 的行 UPDATE 回 NULL 并恢复 state。

## 8. 新窗口开工建议

1. 读本文件 + project_memory.md 即可开工；真实源密钥都在 db 里加密存储，无需用户提供。
2. 改代码后必跑：tsc 构建 → vitest 56/56 → 涉及 HTTP/面板时重启服务并实测/浏览器验证。
3. 接入新平台标准流程：探测脚本（%TEMP%，用完删）确认 base/models/chat + 免费口径 → 写 adapter（staticFreeModels 只收确认免费款）→ registry/types/panel 三处注册 → tsc+vitest → 重启服务 → POST /admin/providers 落库 → 端到端实测 → 更新 memory。
