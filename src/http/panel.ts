/**
 * 极简面板（FR-08）：一屏看懂"谁在干活、还剩多少、切了几次"。
 * 源卡片（余量条/状态/健康度）+ 切换事件流 + 暂停/恢复 + 每日校准 + 防扣费计数。
 * 不做计费、不做多租户控制台。
 */
export const panelHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>FreePool Router · 极简面板</title>
<style>
  :root{--ink:#1a2233;--sub:#5a6478;--line:#e3e7ef;--bg:#f7f8fb;--card:#fff;--pri:#2b5cff;--ok:#0a7d4f;--warn:#a15c00;--bad:#b3261e}
  *{box-sizing:border-box}
  body{margin:0;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:var(--ink);background:var(--bg);font-size:14px;line-height:1.6}
  .wrap{max-width:860px;margin:0 auto;padding:24px 20px 60px}
  h1{font-size:20px;margin:0 0 2px}
  .sub{color:var(--sub);font-size:12.5px;margin-bottom:20px}
  .row{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:16px}
  .stat{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 14px;font-size:13px}
  .stat b{font-size:16px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:12px}
  .card h3{margin:0 0 6px;font-size:15px;display:flex;align-items:center;gap:8px}
  .pill{border-radius:99px;padding:1px 9px;font-size:11.5px;font-weight:600}
  .st-available{background:#e8f6ee;color:var(--ok)}
  .st-cooling{background:#fff1d9;color:var(--warn)}
  .st-exhausted{background:#fdecea;color:var(--bad)}
  .st-disabled{background:#eee;color:var(--sub)}
  .st-pending_calibration{background:#f0e8ff;color:#5b2ca8}
  .bar{height:8px;background:#eef1f7;border-radius:99px;overflow:hidden;margin:6px 0}
  .bar i{display:block;height:100%;background:var(--pri);border-radius:99px;transition:width .3s}
  .meta{color:var(--sub);font-size:12px}
  .btn{border:1px solid var(--line);background:#fff;border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer}
  .btn:hover{border-color:var(--pri);color:var(--pri)}
  .btn.warn{color:var(--bad)}
  form{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin-bottom:20px;display:flex;gap:8px;flex-wrap:wrap}
  form input,form select{border:1px solid var(--line);border-radius:6px;padding:6px 10px;font-size:13px}
  form input[name=apiKey]{flex:1;min-width:220px}
  .ev{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 12px;margin-bottom:6px;font-size:12.5px;display:flex;gap:10px;flex-wrap:wrap}
  .ev .t{color:var(--sub);min-width:120px}
  .reason{border-radius:4px;padding:0 6px;font-size:11px;background:#eef1f7}
  .r-http_429{background:#fff1d9;color:var(--warn)} .r-http_5xx,.r-connect_error,.r-stream_interrupted,.r-first_byte_timeout{background:#fdecea;color:var(--bad)}
  .r-billing_risk_blocked,.r-billing_error_4xx{background:#ffe0de;color:var(--bad);font-weight:700}
  h2{font-size:15px;margin:24px 0 10px;border-bottom:1px solid var(--line);padding-bottom:6px}
  #keybox{display:flex;gap:8px;margin-bottom:16px}
  #keybox input{flex:0 0 320px;border:1px solid var(--line);border-radius:6px;padding:6px 10px}
  .empty{color:var(--sub);font-size:13px;padding:20px;text-align:center;border:1px dashed var(--line);border-radius:10px}
  .tabs{display:flex;gap:6px;border-bottom:2px solid var(--line);margin:24px 0 0}
  .tab{border:none;background:none;padding:8px 14px;font-size:14px;font-weight:600;color:var(--sub);cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-2px}
  .tab.active{color:var(--pri);border-bottom-color:var(--pri)}
  table.radar{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:12.5px}
  table.radar th{background:#f0f3f9;text-align:left;padding:8px 10px;font-size:12px;color:var(--sub);white-space:nowrap}
  table.radar td{padding:8px 10px;border-top:1px solid var(--line);vertical-align:middle;white-space:nowrap}
  table.radar .rbar{height:6px;background:#eef1f7;border-radius:99px;overflow:hidden;min-width:90px}
  table.radar .rbar i{display:block;height:100%;background:var(--pri);border-radius:99px}
  table.radar tr.st-cooling td{background:#fffdf4} table.radar tr.st-exhausted td{background:#fff7f6} table.radar tr.st-disabled td{color:var(--sub)}
</style>
</head>
<body>
<div class="wrap">
  <h1>FreePool Router</h1>
  <div class="sub">免费池聚合 · 择优路由 · 快速替补 —— 零付费调用 · 零遥测 · 密钥本地加密</div>

  <div id="keybox">
    <input id="localKey" type="password" placeholder="统一本地密钥（首次启动日志中查看）">
    <button class="btn" onclick="saveKey()">保存密钥</button>
    <button class="btn" onclick="calibrate()">立即每日校准</button>
  </div>

  <div class="row" id="stats"></div>

  <h2>添加免费源</h2>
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
    <button class="btn" type="submit">接入（验证后加密落库）</button>
  </form>

  <div class="tabs">
    <button class="tab active" data-tab="pool">池状态</button>
    <button class="tab" data-tab="radar">额度雷达</button>
  </div>

  <div id="tab-pool">
    <h2>池状态</h2>
    <div id="providers"></div>

    <h2>最近事件（切换 / 拦截 / 校准）</h2>
    <div id="events"></div>
  </div>

  <div id="tab-radar" style="display:none">
    <h2>额度雷达 · 全池一屏对比</h2>
    <div id="radar"></div>
    <div class="meta" style="margin-top:8px">排序：可用源优先，健康分降级；冷却剩余为倒计时；余量为台账本地口径（百分比 = 余量 / 初始额度）。</div>
  </div>
</div>
<script>
const $ = (s) => document.querySelector(s);
const key = () => localStorage.getItem('fp_key') || '';
function saveKey(){ localStorage.setItem('fp_key', $('#localKey').value.trim()); load(); }
async function api(path, opts={}){
  const r = await fetch(path, {...opts, headers:{'Content-Type':'application/json', Authorization:'Bearer '+key(), ...(opts.headers||{})}});
  if(r.status===401){ $('#stats').innerHTML='<div class="stat" style="color:var(--bad)">密钥无效，请先在上方输入统一本地密钥</div>'; throw new Error('unauthorized'); }
  return r.json();
}
const stateText = {available:'可用',cooling:'冷却中',exhausted:'额度耗尽',disabled:'已停用',pending_calibration:'待校准'};
const reasonText = {connect_error:'连接失败',http_429:'429 限流',http_5xx:'5xx 错误',http_4xx:'4xx 错误',first_byte_timeout:'首字节超时',stream_interrupted:'流中断',billing_risk_blocked:'付费风险拦截',billing_error_4xx:'计费类错误'};
function fmtTs(ts){ return new Date(ts).toLocaleTimeString('zh-CN',{hour12:false}); }
function fmtTokens(n){ if(n===null||n===undefined) return '不限（永久免费/无口径）'; return n>=1e6 ? (n/1e6).toFixed(1)+'M' : n>=1e3 ? (n/1e3).toFixed(1)+'K' : n; }

async function load(){
  let s;
  try{ s = await api('/admin/state'); }catch(e){ return; }
  $('#stats').innerHTML =
    '<div class="stat">源 <b>'+s.providers.length+'</b></div>'+
    '<div class="stat">可用 <b>'+s.providers.filter(p=>p.state==='available').length+'</b></div>'+
    '<div class="stat" style="color:var(--bad)">拦截付费风险调用 <b>'+s.blockedCount+'</b> 次</div>'+
    '<div class="stat">今日切换 <b>'+s.events.filter(e=>e.kind==='switch'&&new Date(e.ts).toDateString()===new Date().toDateString()).length+'</b> 次</div>';
  $('#providers').innerHTML = s.providers.length===0 ? '<div class="empty">还没有免费源。用上方表单接入第一家的 API Key。</div>' : s.providers.map(p=>{
    const q = p.quota;
    const pct = q && q.remainingTokens!==null && q.grantedTokens>0 ? Math.max(0,Math.min(100, q.remainingTokens/q.grantedTokens*100)) : 100;
    const cooling = p.coolingUntil && p.coolingUntil>Date.now();
    return '<div class="card"><h3>'+p.name+
      '<span class="pill st-'+p.state+'">'+(cooling?'冷却中':stateText[p.state])+'</span>'+
      '<span style="font-size:11px;color:var(--sub)">健康度 '+p.healthScore+'</span>'+
      '<span style="flex:1"></span>'+
      '<button class="btn" data-id="'+p.id+'" data-act="'+(p.state==='disabled'?'resume':'pause')+'">'+(p.state==='disabled'?'恢复':'暂停')+'</button>'+
      '<button class="btn warn" data-id="'+p.id+'" data-act="del" data-name="'+p.name+'">删除</button></h3>'+
      '<div class="bar"><i style="width:'+pct+'%"></i></div>'+
      '<div class="meta">余量 <b>'+fmtTokens(q?q.remainingTokens:null)+'</b> / 初始 '+fmtTokens(q?q.grantedTokens:0)+
      ' · 刷新节奏 '+(q?q.refreshCadence:'-')+(q&&q.expiresAt?' · 有效期至 '+q.expiresAt:'')+
      ' · '+q.source+'</div>'+
      '<div class="meta">模型 '+p.models.length+' 个（T1 '+p.models.filter(m=>m.tier==='T1').length+' / T2 '+p.models.filter(m=>m.tier==='T2').length+'）'+
      ' · Key 池 '+((p.keys&&p.keys.length)?(p.keys.filter(function(k){return k.state==='active';}).length+'/'+p.keys.length+' 枚可用'):'主 Key 单发')+
      ' · '+p.rpmLimit+' RPM / '+p.tpmLimit+' TPM · 健康样本 '+((p.health?p.health.successCount24h:0)+(p.health?p.health.failCount24h:0))+
      ' · 仅免费模式 '+(p.freeOnlyMode?'开':'关')+'</div>'+
      (p.stateReason?'<div class="meta" style="color:var(--warn)">'+p.stateReason+'</div>':'')+
      '</div>';
  }).join('');
  $('#events').innerHTML = s.events.length===0 ? '<div class="empty">暂无事件</div>' : s.events.map(e=>
    '<div class="ev"><span class="t">'+fmtTs(e.ts)+'</span>'+
    (e.reasonCode?'<span class="reason r-'+e.reasonCode+'">'+(reasonText[e.reasonCode]||e.reasonCode)+'</span>':'')+
    '<span>'+e.detail+'</span>'+
    (e.switchMs!==null&&e.switchMs!==undefined?'<span class="t" style="min-width:auto">切换耗时 '+e.switchMs+'ms</span>':'')+
    '</div>').join('');
  renderRadar(s);
}

// P1-4 额度雷达：全池一屏对比（可用优先、健康分降序）
function renderRadar(s){
  const stateOrder = {available:0,cooling:1,exhausted:2,pending_calibration:3,disabled:4};
  const rows = s.providers.slice().sort(function(a,b){
    const d = (stateOrder[a.state]||9)-(stateOrder[b.state]||9);
    return d!==0 ? d : b.healthScore-a.healthScore;
  });
  if(rows.length===0){ $('#radar').innerHTML='<div class="empty">还没有免费源。接入后这里给出全池余量/健康/冷却的一屏对比。</div>'; return; }
  const today = new Date().toDateString();
  const html = '<table class="radar"><thead><tr>'+
    '<th>源</th><th>平台</th><th>状态</th><th>余量</th><th>刷新</th><th>健康分</th><th>24h 成功率</th><th>冷却剩余</th><th>今日切换</th><th>Key 池</th>'+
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
      return '<tr class="st-'+p.state+'">'+
        '<td><b>'+p.name+'</b></td>'+
        '<td>'+p.type+'</td>'+
        '<td><span class="pill st-'+p.state+'">'+stateText[p.state]+'</span></td>'+
        '<td><div class="rbar"><i style="width:'+pct+'%"></i></div><span class="meta">'+fmtTokens(q?q.remainingTokens:null)+'</span></td>'+
        '<td>'+(q?q.refreshCadence:'-')+'</td>'+
        '<td>'+p.healthScore+'</td>'+
        '<td>'+rate+'</td>'+
        '<td>'+coolLeft+'</td>'+
        '<td>'+sw+'</td>'+
        '<td>'+keys+'</td>'+
        '</tr>';
    }).join('')+
    '</tbody></table>';
  $('#radar').innerHTML = html;
}

// tab 切换（事件委托，data-tab）
document.addEventListener('click', function(ev){
  const t = ev.target.closest('button[data-tab]');
  if(!t) return;
  document.querySelectorAll('.tab').forEach(function(x){ x.classList.toggle('active', x===t); });
  document.getElementById('tab-pool').style.display = t.getAttribute('data-tab')==='pool' ? '' : 'none';
  document.getElementById('tab-radar').style.display = t.getAttribute('data-tab')==='radar' ? '' : 'none';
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
