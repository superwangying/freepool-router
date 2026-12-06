/**
 * 极简面板（FR-08）：一屏看懂"谁在干活、还剩多少、切了几次"。
 * UI 重构：Executive Sharp（白底纯黑 / 零圆角 / 发丝线 / 高数据密度），light/dark 双主题。
 * 总览（动态表格）+ 接入（第三方平台接入明细）+ 源卡片（余量条/状态/健康度）+ 切换事件流 + 暂停/恢复 + 每日校准 + 防扣费计数。
 * 不做计费、不做多租户控制台。
 */
import { PLATFORM_META } from './platformMeta.js';

export const panelHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>FreePool Router · 面板</title>
<script>try{var t=localStorage.getItem('fp_theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.setAttribute('data-theme',t);}catch(e){}</script>
<style>
  :root{--bg:#ffffff;--ink:#0a0a0b;--sub:#5c5c5c;--muted:#71717a;--line:#e4e4e7;--zebra:#fafafa;--fill:#0a0a0b;--fill-ink:#ffffff;--ok:#0a7d4f;--warn:#a15c00;--bad:#b3261e;--pend:#5b2ca8}
  html[data-theme=dark]{--bg:#0a0a0b;--ink:#fafafa;--sub:#a1a1aa;--muted:#8b8b93;--line:#26262a;--zebra:#121215;--fill:#fafafa;--fill-ink:#0a0a0b}
  *{box-sizing:border-box}
  html{background:var(--bg)}
  body{margin:0;font-family:"Inter","Segoe UI",system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--ink);background:var(--bg);font-size:13px;line-height:1.55;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1440px;margin:0 auto;padding:32px 32px 56px}
  @media(max-width:760px){.wrap{padding:20px 16px 48px}.kpi-v{font-size:22px}}
  .hd{display:flex;justify-content:space-between;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:20px}
  h1{font-size:24px;font-weight:700;letter-spacing:-.5px;margin:0 0 4px}
  .sub{color:var(--sub);font-size:13px}
  .hd-r{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
  .badge{background:var(--fill);color:var(--fill-ink);font-size:11px;font-weight:500;padding:7px 10px;white-space:nowrap}
  .btn{border:1px solid var(--ink);background:transparent;color:var(--ink);padding:8px 12px;font-size:12px;font-weight:500;cursor:pointer;font-family:inherit;border-radius:0}
  .btn:hover{background:var(--ink);color:var(--fill-ink)}
  .btn.pri{background:var(--fill);color:var(--fill-ink);border-color:var(--fill)}
  .btn.pri:hover{background:var(--fill);color:var(--fill-ink);opacity:.85}
  .btn.sm{padding:4px 9px;font-size:11.5px}
  .btn.warn{color:var(--bad);border-color:var(--line)}
  .btn.warn:hover{background:var(--bad);border-color:var(--bad);color:#fff}
  #keybox{display:flex;gap:12px;margin-bottom:24px}
  #keybox input{flex:1;height:40px;border:1px solid var(--line);background:transparent;color:var(--ink);padding:0 12px;font-size:13px;font-family:inherit;border-radius:0;min-width:0}
  #keybox input:focus{outline:none;border-color:var(--ink)}
  #keybox .btn{height:40px;white-space:nowrap}
  .kpis{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap;margin-bottom:24px}
  .kpi-l{font-size:11px;font-weight:500;letter-spacing:1px;color:var(--muted);margin-bottom:4px}
  .kpi-v{font-size:28px;font-weight:600;font-variant-numeric:tabular-nums}
  .kpi-v.neg{color:var(--bad)}
  .auth-err{color:var(--bad);font-size:13px}
  .sec-t{font-size:15px;font-weight:600;margin-bottom:10px}
  form{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:28px}
  form select,form input{height:40px;border:1px solid var(--line);background:transparent;color:var(--ink);padding:0 12px;font-size:13px;font-family:inherit;border-radius:0;min-width:0}
  form select{width:220px}
  form input[name=name]{flex:1;min-width:180px}
  form input[name=apiKey]{flex:1;min-width:220px}
  form select:focus,form input:focus{outline:none;border-color:var(--ink)}
  form .btn{height:40px;white-space:nowrap}
  .tabs{display:flex;gap:28px;border-bottom:1px solid var(--line);margin-bottom:16px}
  .tab{position:relative;border:none;background:none;padding:8px 0 10px;font-size:13px;font-weight:400;color:var(--sub);cursor:pointer;font-family:inherit}
  .tab.active{color:var(--ink);font-weight:600}
  .tab.active::after{content:"";position:absolute;left:0;bottom:-1px;width:32px;height:2px;background:var(--ink)}
  .sec-head{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:10px}
  .sec-title{font-size:15px;font-weight:600}
  .legend{font-size:12px;color:var(--muted)}
  table.grid{width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums}
  table.grid th{font-size:11px;font-weight:500;letter-spacing:.5px;color:var(--muted);text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
  table.grid td{padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:middle;white-space:nowrap}
  table.grid tbody tr:nth-child(even){background:var(--zebra)}
  table.grid .r{text-align:right}
  table.grid .idx{color:var(--muted);width:32px}
  table.grid b{font-weight:600}
  .type{color:var(--muted);font-size:11px;margin-left:6px}
  .tag{display:inline-block;font-size:11px;font-weight:600;padding:2px 8px;border:1px solid currentColor}
  .st-available{color:var(--ok)}
  .st-cooling{color:var(--warn)}
  .st-exhausted{color:var(--bad)}
  .st-disabled{color:var(--muted)}
  .st-pending_calibration{color:var(--pend)}
  .card{border:1px solid var(--line);padding:14px 16px;margin-bottom:12px}
  .card h3{margin:0 0 6px;font-size:14px;font-weight:600;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .spacer{flex:1}
  .mini{font-size:11px;color:var(--muted);font-weight:400}
  .bar{height:6px;background:var(--zebra);border:1px solid var(--line);overflow:hidden;margin:8px 0}
  .bar i{display:block;height:100%;background:var(--fill);transition:width .3s}
  .meta{color:var(--sub);font-size:12px}
  .ev{display:flex;gap:10px;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line);font-size:12.5px}
  .ev .t{color:var(--muted);min-width:120px;font-variant-numeric:tabular-nums}
  .reason{font-size:11px;font-weight:600;padding:1px 6px;border:1px solid currentColor}
  .r-http_429{color:var(--warn)}
  .r-http_5xx,.r-connect_error,.r-stream_interrupted,.r-first_byte_timeout{color:var(--bad)}
  .r-http_4xx{color:var(--warn)}
  .r-billing_risk_blocked,.r-billing_error_4xx{background:var(--bad);border-color:var(--bad);color:#fff;font-weight:700}
  .rbar{height:6px;background:var(--line);overflow:hidden;min-width:90px}
  .rbar i{display:block;height:100%;background:var(--fill)}
  .empty{color:var(--sub);font-size:13px;padding:24px;text-align:center;border:1px dashed var(--line)}
  .qs{border:1px solid var(--line);padding:10px 12px;font-size:12.5px;color:var(--sub);margin-bottom:14px}
  .qs b{color:var(--ink);font-weight:600}
  .chgrid{display:grid;grid-template-columns:1fr 1fr;gap:4px 24px;margin:8px 0}
  @media(max-width:760px){.chgrid{grid-template-columns:1fr}}
  .ch-l{display:inline-block;min-width:64px;color:var(--muted);font-size:11px}
  .ch-v{font-size:12.5px}
  .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .chip{font-family:ui-monospace,Consolas,"Courier New",monospace;font-size:11.5px;border:1px solid var(--line);padding:2px 7px;color:var(--ink)}
  .tag.mute{color:var(--muted)}
  .foot{margin-top:24px;font-size:11px;color:var(--muted)}
</style>
</head>
<body>
<div class="wrap">
  <header class="hd">
    <div class="hd-l">
      <h1>FreePool Router</h1>
      <div class="sub">免费池聚合 · 择优路由 · 快速替补 —— 零付费调用 · 零遥测 · 密钥本地加密</div>
    </div>
    <div class="hd-r">
      <span class="badge">密钥已加密 · 每日 06:00 校准</span>
      <button class="btn" id="themeBtn" type="button">深色模式</button>
      <button class="btn" onclick="calibrate()" type="button">立即每日校准</button>
    </div>
  </header>

  <div id="keybox">
    <input id="localKey" type="password" placeholder="统一本地密钥（首次启动日志中查看）">
    <button class="btn pri" onclick="saveKey()" type="button">保存密钥</button>
  </div>

  <div class="kpis" id="stats"></div>

  <div class="sec-t">添加免费源</div>
  <form onsubmit="addProvider(event)">
    <select name="type">
      <option value="ark">火山方舟</option>
      <option value="bailian">阿里云百炼</option>
      <option value="zhipu">智谱 BigModel</option>
      <option value="siliconflow">硅基流动</option>
      <option value="openrouter">OpenRouter 海外兜底</option>
      <option value="kenari">Kenari 免费池</option>
      <option value="agnes">Agnes AI</option>
      <option value="nvidia">NVIDIA NIM</option>
      <option value="amd">AMD Radeon 开发者</option>
      <option value="modelscope">魔搭 ModelScope</option>
      <option value="sensenova">商汤日日新 Token Plan</option>
      <option value="opencode">OpenCode Zen</option>
      <option value="stepfun">阶跃星辰 StepFun</option>
      <option value="qiniu">七牛云 AI 推理</option>
      <option value="mock">Mock 仿真源</option>
    </select>
    <input name="name" placeholder="备注名（可选）">
    <input name="apiKey" type="password" placeholder="该平台 API Key" required>
    <button class="btn pri" type="submit">接入（验证后加密落库）</button>
  </form>

  <nav class="tabs">
    <button class="tab active" data-tab="overview" type="button">总览</button>
    <button class="tab" data-tab="pool" type="button">池状态</button>
    <button class="tab" data-tab="radar" type="button">额度雷达</button>
    <button class="tab" data-tab="channel" type="button">接入</button>
  </nav>

  <div id="tab-overview">
    <div class="sec-head">
      <span class="sec-title">总览</span>
      <span class="legend">排序：可用源优先，健康分降级；台账余量为本地加密账本口径</span>
    </div>
    <div id="overview"></div>
  </div>

  <div id="tab-pool" style="display:none">
    <div class="sec-head"><span class="sec-title">池状态</span></div>
    <div id="providers"></div>

    <div class="sec-head">
      <span class="sec-title">最近事件</span>
      <span class="legend">切换 / 拦截 / 校准</span>
    </div>
    <div id="events"></div>
  </div>

  <div id="tab-radar" style="display:none">
    <div class="sec-head">
      <span class="sec-title">额度雷达</span>
      <span class="legend">排序：可用源优先，健康分降级；冷却剩余为倒计时；余量为台账本地口径（百分比 = 余量 / 初始额度）</span>
    </div>
    <div id="radar"></div>
  </div>

  <div id="tab-channel" style="display:none">
    <div class="sec-head">
      <span class="sec-title">第三方平台接入明细</span>
      <span class="legend">免费口径与限流参数为实测文档口径；接入状态与模型别名为实时数据</span>
    </div>
    <div class="qs">接入速查：接口地址 <b>http://127.0.0.1:8787/v1</b> · API Key = data\\config.json 的 <b>localKey</b> · 模型名 <b>auto</b>（自动择优）或下方任意别名</div>
    <div id="channels"></div>
  </div>

  <div class="foot">健康分基于 24h 滚动样本；台账余量为本地加密账本口径，仅供排障参考。</div>
</div>
<script>
const PLATFORMS = ${JSON.stringify(PLATFORM_META)};
const $ = (s) => document.querySelector(s);
const key = () => localStorage.getItem('fp_key') || '';
function saveKey(){ localStorage.setItem('fp_key', $('#localKey').value.trim()); load(); }

// 主题切换：浅色/深色，持久化 + 跟随系统
const themeBtn = document.getElementById('themeBtn');
function applyTheme(t){
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem('fp_theme', t);
  themeBtn.textContent = t === 'dark' ? '浅色模式' : '深色模式';
}
applyTheme(document.documentElement.getAttribute('data-theme') || 'light');
themeBtn.addEventListener('click', function(){
  applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
});

async function api(path, opts={}){
  const r = await fetch(path, {...opts, headers:{'Content-Type':'application/json', Authorization:'Bearer '+key(), ...(opts.headers||{})}});
  if(r.status===401){ $('#stats').innerHTML='<div class="auth-err">密钥无效，请先在上方输入统一本地密钥</div>'; throw new Error('unauthorized'); }
  return r.json();
}
const stateText = {available:'可用',cooling:'冷却中',exhausted:'额度耗尽',disabled:'已停用',pending_calibration:'待校准'};
const reasonText = {connect_error:'连接失败',http_429:'429 限流',http_5xx:'5xx 错误',http_4xx:'4xx 错误',first_byte_timeout:'首字节超时',stream_interrupted:'流中断',billing_risk_blocked:'付费风险拦截',billing_error_4xx:'计费类错误'};
function fmtTs(ts){ return new Date(ts).toLocaleTimeString('zh-CN',{hour12:false}); }
function fmtTokens(n){ if(n===null||n===undefined) return '不限（永久免费/无口径）'; return n>=1e6 ? (n/1e6).toFixed(1)+'M' : n>=1e3 ? (n/1e3).toFixed(1)+'K' : n; }
function sortPool(list){
  const stateOrder = {available:0,cooling:1,exhausted:2,pending_calibration:3,disabled:4};
  return list.slice().sort(function(a,b){
    const d = (stateOrder[a.state]||9)-(stateOrder[b.state]||9);
    return d!==0 ? d : b.healthScore-a.healthScore;
  });
}
function tagOf(p){
  const cooling = p.coolingUntil && p.coolingUntil>Date.now();
  return '<span class="tag st-'+p.state+'">'+(cooling?'冷却中':stateText[p.state])+'</span>';
}

async function load(){
  let s;
  try{ s = await api('/admin/state'); }catch(e){ return; }

  // KPI 条
  const avail = s.providers.filter(function(p){return p.state==='available';}).length;
  const today = new Date().toDateString();
  const switches = s.events.filter(function(e){return e.kind==='switch'&&new Date(e.ts).toDateString()===today;}).length;
  $('#stats').innerHTML =
    '<div class="kpi"><div class="kpi-l">免费源</div><div class="kpi-v">'+s.providers.length+'</div></div>'+
    '<div class="kpi"><div class="kpi-l">可用源</div><div class="kpi-v">'+avail+'</div></div>'+
    '<div class="kpi"><div class="kpi-l">拦截付费风险</div><div class="kpi-v'+(s.blockedCount>0?' neg':'')+'">'+s.blockedCount+' 次</div></div>'+
    '<div class="kpi"><div class="kpi-l">今日切换</div><div class="kpi-v">'+switches+' 次</div></div>';

  renderOverview(s);
  renderChannel(s);

  $('#providers').innerHTML = s.providers.length===0 ? '<div class="empty">还没有免费源。用上方表单接入第一家的 API Key。</div>' : s.providers.map(function(p){
    const q = p.quota;
    const pct = q && q.remainingTokens!==null && q.grantedTokens>0 ? Math.max(0,Math.min(100, q.remainingTokens/q.grantedTokens*100)) : 100;
    return '<div class="card"><h3>'+p.name+
      tagOf(p)+
      '<span class="mini">健康度 '+p.healthScore+'</span>'+
      '<span class="spacer"></span>'+
      '<button class="btn sm" data-id="'+p.id+'" data-act="'+(p.state==='disabled'?'resume':'pause')+'">'+(p.state==='disabled'?'恢复':'暂停')+'</button>'+
      '<button class="btn sm warn" data-id="'+p.id+'" data-act="del" data-name="'+p.name+'">删除</button></h3>'+
      '<div class="bar"><i style="width:'+pct+'%"></i></div>'+
      '<div class="meta">余量 <b>'+fmtTokens(q?q.remainingTokens:null)+'</b> / 初始 '+fmtTokens(q?q.grantedTokens:0)+
      ' · 刷新节奏 '+(q?q.refreshCadence:'-')+(q&&q.expiresAt?' · 有效期至 '+q.expiresAt:'')+
      ' · '+q.source+'</div>'+
      '<div class="meta">模型 '+p.models.length+' 个（T1 '+p.models.filter(function(m){return m.tier==='T1';}).length+' / T2 '+p.models.filter(function(m){return m.tier==='T2';}).length+'）'+
      ' · Key 池 '+((p.keys&&p.keys.length)?(p.keys.filter(function(k){return k.state==='active';}).length+'/'+p.keys.length+' 枚可用'):'主 Key 单发')+
      ' · '+p.rpmLimit+' RPM / '+p.tpmLimit+' TPM · 健康样本 '+((p.health?p.health.successCount24h:0)+(p.health?p.health.failCount24h:0))+
      ' · 仅免费模式 '+(p.freeOnlyMode?'开':'关')+'</div>'+
      (p.stateReason?'<div class="meta" style="color:var(--warn)">'+p.stateReason+'</div>':'')+
      '</div>';
  }).join('');
  $('#events').innerHTML = s.events.length===0 ? '<div class="empty">暂无事件</div>' : s.events.map(function(e){
    return '<div class="ev"><span class="t">'+fmtTs(e.ts)+'</span>'+
    (e.reasonCode?'<span class="reason r-'+e.reasonCode+'">'+(reasonText[e.reasonCode]||e.reasonCode)+'</span>':'')+
    '<span>'+e.detail+'</span>'+
    (e.switchMs!==null&&e.switchMs!==undefined?'<span class="t" style="min-width:auto">切换耗时 '+e.switchMs+'ms</span>':'')+
    '</div>';
  }).join('');
  renderRadar(s);
}

// 总览：全池一屏表格（可用优先、健康分降序）
function renderOverview(s){
  const rows = sortPool(s.providers);
  if(rows.length===0){ $('#overview').innerHTML='<div class="empty">还没有免费源。接入后这里给出全池余量/健康的一屏总览。</div>'; return; }
  const today = new Date().toDateString();
  $('#overview').innerHTML = '<table class="grid"><thead><tr>'+
    '<th class="idx">#</th><th>免费源 / 平台</th><th>状态</th><th class="r">台账余量</th><th class="r">健康分</th><th class="r">模型</th><th class="r">今日切换</th>'+
    '</tr></thead><tbody>'+
    rows.map(function(p,i){
      const q = p.quota;
      const led = (q && q.remainingTokens!==null && q.remainingTokens!==undefined)
        ? fmtTokens(q.remainingTokens)+' / '+fmtTokens(q.grantedTokens||0)
        : '不限额';
      const sw = s.events.filter(function(e){return e.kind==='switch'&&e.providerId===p.id&&new Date(e.ts).toDateString()===today;}).length;
      return '<tr>'+
        '<td class="idx">'+(i+1)+'</td>'+
        '<td><b>'+p.name+'</b><span class="type">'+p.type+'</span></td>'+
        '<td>'+tagOf(p)+'</td>'+
        '<td class="r">'+led+'</td>'+
        '<td class="r">'+p.healthScore+'</td>'+
        '<td class="r">'+p.models.length+'</td>'+
        '<td class="r">'+sw+'</td>'+
        '</tr>';
    }).join('')+
    '</tbody></table>';
}

// 额度雷达：全池一屏对比（可用优先、健康分降序）
function renderRadar(s){
  const rows = sortPool(s.providers);
  if(rows.length===0){ $('#radar').innerHTML='<div class="empty">还没有免费源。接入后这里给出全池余量/健康/冷却的一屏对比。</div>'; return; }
  const today = new Date().toDateString();
  const html = '<table class="grid"><thead><tr>'+
    '<th>源</th><th>平台</th><th>状态</th><th>余量</th><th>刷新</th><th class="r">健康分</th><th class="r">24h 成功率</th><th class="r">冷却剩余</th><th class="r">今日切换</th><th class="r">Key 池</th>'+
    '</tr></thead><tbody>'+
    rows.map(function(p){
      const q = p.quota;
      const pct = q && q.remainingTokens!==null && q.grantedTokens>0 ? Math.max(0,Math.min(100,q.remainingTokens/q.grantedTokens*100)) : 100;
      const h = p.health;
      const total = (h?h.successCount24h:0)+(h?h.failCount24h:0);
      const rate = total>0 ? Math.round((h?h.successCount24h:0)/total*100)+'%' : '-';
      const coolLeft = p.coolingUntil && p.coolingUntil>Date.now() ? Math.ceil((p.coolingUntil-Date.now())/1000)+'s' : '-';
      const sw = s.events.filter(function(e){return e.kind==='switch'&&e.providerId===p.id&&new Date(e.ts).toDateString()===today;}).length;
      const keys = p.keys&&p.keys.length ? p.keys.filter(function(k){return k.state==='active';}).length+'/'+p.keys.length : '-';
      return '<tr>'+
        '<td><b>'+p.name+'</b></td>'+
        '<td>'+p.type+'</td>'+
        '<td>'+tagOf(p)+'</td>'+
        '<td><div class="rbar"><i style="width:'+pct+'%"></i></div><span class="meta">'+fmtTokens(q?q.remainingTokens:null)+'</span></td>'+
        '<td>'+(q?q.refreshCadence:'-')+'</td>'+
        '<td class="r">'+p.healthScore+'</td>'+
        '<td class="r">'+rate+'</td>'+
        '<td class="r">'+coolLeft+'</td>'+
        '<td class="r">'+sw+'</td>'+
        '<td class="r">'+keys+'</td>'+
        '</tr>';
    }).join('')+
    '</tbody></table>';
  $('#radar').innerHTML = html;
}

// 接入：第三方平台接入明细（静态口径 + 实时状态合并）
function chRow(l, v){ return '<div><span class="ch-l">'+l+'</span><span class="ch-v">'+v+'</span></div>'; }
function renderChannel(s){
  const byType = {};
  s.providers.forEach(function(p){ (byType[p.type] = byType[p.type] || []).push(p); });
  $('#channels').innerHTML = PLATFORMS.map(function(m){
    const ps = byType[m.type] || [];
    const p = ps[0];
    const connected = !!p;
    let cnt = 0, chips = '';
    if (p){
      const aliases = [];
      p.models.forEach(function(mm){ if(aliases.indexOf(mm.alias)<0) aliases.push(mm.alias); });
      cnt = aliases.length;
      chips = '<div class="chips">'+aliases.map(function(a){return '<span class="chip">'+a+'</span>';}).join('')+'</div>';
    }
    const stTag = connected ? tagOf(p) : '<span class="tag mute">未接入</span>';
    return '<div class="card"><h3>'+m.name+
      '<span class="type">'+m.type+'</span>'+
      stTag+
      '<span class="mini">模型 '+cnt+(ps.length>1?'（'+ps.length+' 个实例）':'')+'</span>'+
      (p?'<span class="mini">台账余量 '+fmtTokens(p.quota?p.quota.remainingTokens:null)+'</span>':'')+
      '<span class="spacer"></span></h3>'+
      '<div class="chgrid">'+
        chRow('免费口径', m.scope)+
        chRow('免费额度', m.quota)+
        chRow('频率限制', m.rpm+' · TPM '+m.tpm)+
        chRow('并发', m.conc)+
        chRow('依据', m.basis)+
      '</div>'+
      (m.note?'<div class="meta" style="color:var(--warn)">'+m.note+'</div>':'')+
      chips+
      '</div>';
  }).join('');
}

// tab 切换（事件委托，data-tab：overview / pool / radar）
document.addEventListener('click', function(ev){
  const t = ev.target.closest('button[data-tab]');
  if(!t) return;
  document.querySelectorAll('.tab').forEach(function(x){ x.classList.toggle('active', x===t); });
  ['overview','pool','radar','channel'].forEach(function(name){
    document.getElementById('tab-'+name).style.display = t.getAttribute('data-tab')===name ? '' : 'none';
  });
});
// 事件委托：池状态卡片上的 暂停/恢复/删除 按钮
document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.getAttribute('data-id');
  const actName = btn.getAttribute('data-act');
  if (actName === 'pause' || actName === 'resume') act(id, actName);
  if (actName === 'del') del(id, btn.getAttribute('data-name') || '');
});
async function addProvider(ev){
  ev.preventDefault();
  const f = ev.target;
  const body = {type:f.type.value, apiKey:f.apiKey.value, name:f.name.value};
  try{
    const r = await api('/admin/providers', {method:'POST', body:JSON.stringify(body)});
    if(!r.ok){ alert('接入失败：'+r.error); return; }
    f.apiKey.value='';
    alert('接入成功：'+r.modelCount+' 个免费模型（'+r.modelSourceNote+'）'+(r.qualified?'':'\\n注意：该源无合格 T1/T2 模型，暂不参与路由'));
    load();
  }catch(e){ alert('接入失败：'+e.message); }
}
async function act(id, action){ await api('/admin/providers/'+id+'/'+action, {method:'POST'}); load(); }
async function del(id, name){ if(!confirm('确认删除免费源「'+name+'」？加密密钥将一并清除。'))return; await api('/admin/providers/'+id, {method:'DELETE'}); load(); }
async function calibrate(){ const r = await api('/admin/calibrate', {method:'POST', body:'{}'}); alert('校准完成：'+JSON.stringify(r.results)); load(); }
load(); setInterval(load, 5000);
</script>
</body>
</html>`;
