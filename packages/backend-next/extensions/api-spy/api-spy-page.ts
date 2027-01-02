/**
 * 观测台的整页(HTML + CSS + 一小段原生 JS,一个文件,不引外部资源)。
 *
 * 为什么不画在桌面壳里:这个地址要能被**桌面上没开壳**的人打开 —— 把 Claude Code /
 * 任意 SDK 指过来之后,在浏览器里看它发了什么。所以页面跟抓包口同一个端口、同一台
 * 服务发出去,自带明暗与排版,不依赖 onething 的渲染层。
 */
export const API_SPY_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>API 观测台 · onething</title>
<style>
  :root {
    --bg: #0b0d12;
    --bg-2: #10131b;
    --bg-3: #161a24;
    --bg-4: #1d2230;
    --line: #262c3b;
    --line-2: #333b4f;
    --text: #e7eaf3;
    --text-2: #a7aec1;
    --text-3: #737c92;
    --accent: #7c9cff;
    --accent-soft: rgba(124, 156, 255, .14);
    --openai: #19b892;
    --anthropic: #e08262;
    --danger: #ff7373;
    --ok: #4ade80;
    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    --r: 12px;
    --shadow: 0 18px 50px rgba(0, 0, 0, .36);
    color-scheme: dark;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0;
    background:
      radial-gradient(900px 420px at 8% -10%, rgba(124, 156, 255, .10), transparent 65%),
      radial-gradient(700px 380px at 100% 0%, rgba(224, 130, 98, .07), transparent 60%),
      var(--bg);
    color: var(--text);
    font: 14px/1.55 var(--sans);
    -webkit-font-smoothing: antialiased;
  }
  button { font: inherit; color: inherit; }
  code, pre { font-family: var(--mono); }
  ::selection { background: rgba(124, 156, 255, .28); }
  ::-webkit-scrollbar { width: 10px; height: 10px; }
  ::-webkit-scrollbar-thumb { background: #2b3346; border-radius: 99px; border: 3px solid transparent; background-clip: padding-box; }
  ::-webkit-scrollbar-track { background: transparent; }

  .shell { display: flex; flex-direction: column; height: 100vh; min-height: 0; }

  header.top {
    display: flex; align-items: center; gap: 18px;
    padding: 16px 22px 12px;
  }
  .brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .logo {
    width: 38px; height: 38px; border-radius: 11px;
    display: grid; place-items: center;
    background: linear-gradient(145deg, rgba(124, 156, 255, .26), rgba(124, 156, 255, .06));
    border: 1px solid rgba(124, 156, 255, .4);
    color: #b8c8ff; font-size: 19px;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, .08);
  }
  .brand h1 { margin: 0; font-size: 15.5px; font-weight: 650; letter-spacing: .01em; }
  .brand p { margin: 1px 0 0; font-size: 12px; color: var(--text-3); }
  .top-spacer { flex: 1; }
  .status {
    display: flex; align-items: center; gap: 8px;
    font-size: 12.5px; color: var(--text-2);
    padding: 7px 12px; border: 1px solid var(--line); border-radius: 99px;
    background: rgba(16, 19, 27, .65); white-space: nowrap;
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 4px rgba(74, 222, 128, .12); }
  .dot.off { background: var(--text-3); box-shadow: 0 0 0 4px rgba(115, 124, 146, .12); }
  .dot.err { background: var(--danger); box-shadow: 0 0 0 4px rgba(255, 115, 115, .12); }
  .actions { display: flex; gap: 8px; }
  .btn {
    appearance: none; border: 1px solid var(--line-2); background: var(--bg-3);
    color: var(--text-2); border-radius: 9px; padding: 7px 12px; font-size: 12.5px;
    cursor: pointer; transition: background .14s ease, color .14s ease, border-color .14s ease;
  }
  .btn:hover { background: var(--bg-4); color: var(--text); border-color: #414b63; }
  .btn:active { transform: translateY(1px); }
  .btn.danger:hover { color: #ffc3c3; border-color: rgba(255, 115, 115, .5); background: rgba(255, 115, 115, .10); }

  .urls {
    display: flex; flex-wrap: wrap; gap: 10px;
    padding: 0 22px 14px;
  }
  .url-card {
    display: flex; align-items: center; gap: 10px;
    border: 1px solid var(--line); background: rgba(16, 19, 27, .72);
    border-radius: 10px; padding: 7px 9px 7px 11px;
    min-width: 0;
  }
  .tag {
    font-size: 10.5px; font-weight: 650; letter-spacing: .05em; text-transform: uppercase;
    padding: 2px 7px; border-radius: 5px; white-space: nowrap;
  }
  .tag.openai { color: var(--openai); background: rgba(25, 184, 146, .11); border: 1px solid rgba(25, 184, 146, .3); }
  .tag.anthropic { color: var(--anthropic); background: rgba(224, 130, 98, .11); border: 1px solid rgba(224, 130, 98, .3); }
  .url-card code { font-size: 12px; color: #c8d1e8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .copy {
    appearance: none; border: 0; background: transparent; color: var(--text-3);
    cursor: pointer; padding: 3px 6px; border-radius: 6px; font-size: 11.5px;
  }
  .copy:hover { color: var(--text); background: var(--bg-4); }

  main.layout {
    flex: 1; min-height: 0;
    display: grid; grid-template-columns: 336px minmax(0, 1fr);
    gap: 14px; padding: 0 22px 20px;
  }

  .pane {
    min-height: 0; display: flex; flex-direction: column;
    border: 1px solid var(--line); background: rgba(13, 16, 23, .86);
    border-radius: var(--r); overflow: hidden;
    box-shadow: var(--shadow);
    backdrop-filter: blur(10px);
  }
  .pane-head {
    display: flex; align-items: center; gap: 8px;
    padding: 12px 14px; border-bottom: 1px solid var(--line);
    font-size: 12px; color: var(--text-2); letter-spacing: .03em;
  }
  .pane-head .pill {
    margin-left: auto; font-size: 11px; color: var(--text-3);
    border: 1px solid var(--line); border-radius: 99px; padding: 1px 8px;
  }
  .list { overflow: auto; min-height: 0; padding: 6px; }
  .item {
    display: block; width: 100%; text-align: left; cursor: pointer;
    border: 1px solid transparent; background: transparent; color: inherit;
    border-radius: 10px; padding: 10px 11px; margin-bottom: 2px;
    transition: background .12s ease, border-color .12s ease;
  }
  .item:hover { background: var(--bg-3); }
  .item.active { background: var(--accent-soft); border-color: rgba(124, 156, 255, .34); }
  .item-top { display: flex; align-items: center; gap: 8px; margin-bottom: 5px; }
  .item-top .time { margin-left: auto; font-size: 11px; color: var(--text-3); font-variant-numeric: tabular-nums; }
  .badge {
    font-size: 10px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase;
    padding: 1px 6px; border-radius: 4px; white-space: nowrap;
  }
  .badge.openai-chat { color: var(--openai); background: rgba(25, 184, 146, .11); }
  .badge.anthropic-messages { color: var(--anthropic); background: rgba(224, 130, 98, .11); }
  .item-model { font-size: 12.5px; font-weight: 600; color: #dfe5f4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item-preview {
    margin-top: 3px; font-size: 11.5px; color: var(--text-3);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .item-stats { display: flex; gap: 10px; margin-top: 6px; font-size: 10.5px; color: #626c84; }
  .item-stats .stream { color: var(--accent); }

  .detail { min-height: 0; overflow: auto; }
  .detail-head { padding: 16px 18px 12px; border-bottom: 1px solid var(--line); }
  .detail-title { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .detail-title h2 { margin: 0; font-size: 16px; font-weight: 640; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 7px; font-size: 11.5px; color: var(--text-3); }
  .meta b { color: var(--text-2); font-weight: 550; }
  .tabs {
    display: flex; gap: 4px; padding: 9px 14px 0; border-bottom: 1px solid var(--line);
    position: sticky; top: 0; z-index: 2; background: rgba(13, 16, 23, .96); backdrop-filter: blur(8px);
  }
  .tab {
    appearance: none; border: 0; background: transparent; color: var(--text-3);
    padding: 8px 10px 10px; font-size: 12.5px; cursor: pointer;
    border-bottom: 2px solid transparent; margin-bottom: -1px; white-space: nowrap;
  }
  .tab:hover { color: var(--text-2); }
  .tab.active { color: var(--text); border-bottom-color: var(--accent); }
  .tab .n { color: var(--text-3); font-size: 11px; margin-left: 4px; }
  .tab-body { padding: 16px 18px 40px; }

  .stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 9px; }
  .stat { border: 1px solid var(--line); background: var(--bg-2); border-radius: 10px; padding: 10px 12px; min-width: 0; }
  .stat .k { font-size: 10.5px; letter-spacing: .05em; color: var(--text-3); text-transform: uppercase; }
  .stat .v { margin-top: 3px; font-size: 13px; color: #dbe1ef; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card { margin-top: 14px; border: 1px solid var(--line); background: var(--bg-2); border-radius: 10px; overflow: hidden; }
  .card-head { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-bottom: 1px solid var(--line); font-size: 11.5px; color: var(--text-3); }
  .card-head .spacer { flex: 1; }
  .card-body { padding: 11px 12px; }
  .kbd { font-family: var(--mono); font-size: 11.5px; color: #c8d1e8; background: var(--bg-4); border: 1px solid var(--line-2); border-radius: 6px; padding: 3px 7px; }
  .hint { color: var(--text-3); font-size: 12px; }

  .tool { border: 1px solid var(--line); background: var(--bg-2); border-radius: 11px; margin-bottom: 10px; overflow: hidden; }
  .tool-head { display: flex; align-items: center; gap: 10px; padding: 10px 12px; background: linear-gradient(180deg, rgba(124, 156, 255, .055), transparent); border-bottom: 1px solid var(--line); }
  .tool-index { font-family: var(--mono); font-size: 10.5px; color: var(--text-3); border: 1px solid var(--line); border-radius: 5px; padding: 1px 5px; }
  .tool-head h3 { margin: 0; font-size: 13px; font-weight: 620; font-family: var(--mono); color: #cdd8ff; }
  .tool-desc { margin: 0; padding: 10px 12px 4px; color: var(--text-2); font-size: 12.5px; white-space: pre-wrap; }
  .tool details { padding: 6px 12px 10px; }
  .tool summary { cursor: pointer; color: var(--text-3); font-size: 11.5px; padding: 3px 0; }
  .tool summary:hover { color: var(--text-2); }
  .tool pre { margin: 7px 0 0; }

  pre {
    margin: 0; padding: 11px 12px; border-radius: 9px;
    background: #0a0c11; border: 1px solid #1f2533;
    color: #c4cde3; font-size: 12px; line-height: 1.6;
    white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere;
    max-height: 62vh; overflow: auto;
  }
  .prompt-box { border: 1px solid var(--line); border-radius: 11px; overflow: hidden; background: var(--bg-2); }
  .prompt-bar { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-bottom: 1px solid var(--line); font-size: 11.5px; color: var(--text-3); }
  .prompt-bar .spacer { flex: 1; }
  .prompt-box pre { border: 0; border-radius: 0; max-height: 68vh; background: transparent; }

  .msgs { display: flex; flex-direction: column; gap: 12px; }
  .msg { border: 1px solid var(--line); border-radius: 11px; background: var(--bg-2); overflow: hidden; }
  .msg > header { display: flex; align-items: center; gap: 9px; padding: 8px 12px; border-bottom: 1px solid var(--line); background: rgba(255, 255, 255, .012); }
  .role { font-size: 11px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; }
  .role-user { color: #8ab4ff; }
  .role-assistant { color: #9fe3c8; }
  .role-system, .role-developer { color: #e3b778; }
  .role-tool, .role-function { color: #c8a6ff; }
  .role-unknown { color: var(--text-3); }
  .msg .idx { margin-left: auto; font-size: 10.5px; color: var(--text-3); font-family: var(--mono); }
  .blocks { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
  .block { border-radius: 8px; }
  .block.text { white-space: pre-wrap; word-break: break-word; color: #d5dced; font-size: 13px; }
  .block-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 6px; }
  .block-head b { font-family: var(--mono); font-size: 12px; color: #cdd8ff; font-weight: 600; }
  .block-head code { font-size: 10.5px; color: var(--text-3); }
  .block.tool-use { border: 1px solid rgba(124, 156, 255, .25); background: rgba(124, 156, 255, .05); padding: 9px 10px; }
  .block.tool-result { border: 1px solid var(--line-2); background: rgba(255, 255, 255, .02); padding: 9px 10px; }
  .block.thinking { border: 1px dashed #38405a; padding: 9px 10px; }
  .block.other { border: 1px dashed #3a3242; padding: 9px 10px; }
  .block pre { max-height: 44vh; }
  .chip {
    font-size: 10px; font-weight: 650; letter-spacing: .04em; text-transform: uppercase;
    color: var(--text-2); background: var(--bg-4); border: 1px solid var(--line-2);
    border-radius: 4px; padding: 1px 6px;
  }
  .chip.tool { color: #b8c8ff; border-color: rgba(124, 156, 255, .35); background: rgba(124, 156, 255, .1); }
  .chip.warn { color: #ffb4b4; border-color: rgba(255, 115, 115, .4); background: rgba(255, 115, 115, .1); }
  .block.image { display: flex; align-items: center; gap: 9px; color: var(--text-2); font-size: 12px; padding: 8px 10px; border: 1px solid var(--line); }

  .empty-big, .empty-small, .empty-inline {
    color: var(--text-3); display: grid; place-items: center; text-align: center;
  }
  .empty-big { flex: 1; min-height: 360px; padding: 40px; }
  .empty-big .inner { max-width: 460px; }
  .empty-big .mark {
    width: 52px; height: 52px; margin: 0 auto 14px; border-radius: 15px;
    display: grid; place-items: center; color: #9fb4ff; font-size: 23px;
    background: radial-gradient(circle at 35% 25%, rgba(124, 156, 255, .25), rgba(124, 156, 255, .04));
    border: 1px solid rgba(124, 156, 255, .3);
  }
  .empty-big h3 { margin: 0 0 6px; font-size: 15px; color: var(--text-2); font-weight: 600; }
  .empty-big p { margin: 0; font-size: 12.5px; line-height: 1.7; }
  .empty-small { padding: 34px 18px; font-size: 12.5px; }
  .empty-inline { padding: 14px; font-size: 12px; }

  .offline {
    position: fixed; inset: 0; z-index: 20;
    display: grid; place-items: center; padding: 24px;
    background: rgba(6, 8, 12, .76); backdrop-filter: blur(6px);
  }
  .offline[hidden] { display: none; }
  .offline .box {
    max-width: 460px; border: 1px solid var(--line-2); background: var(--bg-2);
    border-radius: 16px; padding: 22px 24px; box-shadow: var(--shadow); text-align: center;
  }
  .offline .mark { font-size: 26px; color: var(--text-3); margin-bottom: 8px; }
  .offline h3 { margin: 0 0 6px; font-size: 15px; }
  .offline p { margin: 0; color: var(--text-3); font-size: 12.5px; line-height: 1.7; }

  @media (max-width: 980px) {
    main.layout { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(180px, 36vh) minmax(0, 1fr); }
    .detail { min-height: 0; }
    header.top { flex-wrap: wrap; }
    .top-spacer { display: none; }
  }
</style>
</head>
<body>
<div class="shell">
  <header class="top">
    <div class="brand">
      <div class="logo">◎</div>
      <div>
        <h1>API 观测台</h1>
        <p>把一只客户端指过来,看它这一轮到底发了什么</p>
      </div>
    </div>
    <div class="top-spacer"></div>
    <div class="status"><span class="dot" id="statusDot"></span><span id="statusText">正在连接…</span></div>
    <div class="actions">
      <button class="btn" id="refreshBtn" type="button">刷新</button>
      <button class="btn" id="clearBtn" type="button">清空</button>
      <button class="btn danger" id="pauseBtn" type="button">暂停</button>
    </div>
  </header>

  <div class="urls">
    <div class="url-card">
      <span class="tag openai">OpenAI</span>
      <code id="openaiUrl">—</code>
      <button class="copy" type="button" data-copy-url="openai">复制</button>
    </div>
    <div class="url-card">
      <span class="tag anthropic">Anthropic</span>
      <code id="anthropicUrl">—</code>
      <button class="copy" type="button" data-copy-url="anthropic">复制</button>
    </div>
    <div class="url-card">
      <span class="tag" style="color:var(--text-3);background:var(--bg-3);border:1px solid var(--line)">说明</span>
      <span class="hint">不转发、不校验 key;收到就记下来,再答一句「已记录」。</span>
    </div>
  </div>

  <main class="layout">
    <aside class="pane">
      <div class="pane-head">最近请求 <span class="pill" id="countPill">0</span></div>
      <div class="list" id="list"></div>
      <div class="empty-small" id="listEmpty">还没有请求。把客户端指向上面两个地址之一,再发一轮。</div>
    </aside>
    <section class="pane detail" id="detail">
      <div class="empty-big" id="detailEmpty">
        <div class="inner">
          <div class="mark">◎</div>
          <h3>等一条请求</h3>
          <p>比如把 Claude Code 的 <code>ANTHROPIC_BASE_URL</code> 指到上面那个 Anthropic 地址,或把任意 OpenAI SDK 的 <code>base_url</code> 指到 <code>/v1</code>。请求一到,系统提示词、工具描述与消息都会出现在这里。</p>
        </div>
      </div>
      <div id="detailBody" hidden></div>
    </section>
  </main>
</div>

<div class="offline" id="offline" hidden>
  <div class="box">
    <div class="mark">◌</div>
    <h3 id="offlineTitle">连接已断开</h3>
    <p id="offlineText">观测台可能已经被暂停,或后端已经退出。要重新打开,去「设置 → 扩展 → API 观测台」把开关打开。</p>
  </div>
</div>

<script>
(function () {
  'use strict'
  var TABS = [
    ['overview', '概览', null],
    ['system', 'System', 'system'],
    ['tools', '工具', 'tools'],
    ['messages', '消息', 'messages'],
    ['raw', '请求体 JSON', null]
  ]
  var STORAGE_SELECTED = 'api-spy.selected'
  var STORAGE_TAB = 'api-spy.tab'
  var state = { captures: [], baseUrl: null, openaiBaseUrl: null, anthropicBaseUrl: null, running: false, error: null }
  var selected = saved(STORAGE_SELECTED, null)
  var current = null
  var tab = saved(STORAGE_TAB, 'overview')
  if (!TABS.some(function (one) { return one[0] === tab })) tab = 'overview'
  var paused = false
  var failures = 0
  var pollTimer = null
  var detailSignature = ''

  var listEl = document.getElementById('list')
  var listEmpty = document.getElementById('listEmpty')
  var countPill = document.getElementById('countPill')
  var detailEl = document.getElementById('detail')
  var detailEmpty = document.getElementById('detailEmpty')
  var detailBody = document.getElementById('detailBody')
  var openaiUrl = document.getElementById('openaiUrl')
  var anthropicUrl = document.getElementById('anthropicUrl')
  var statusDot = document.getElementById('statusDot')
  var statusText = document.getElementById('statusText')
  var offline = document.getElementById('offline')
  var offlineTitle = document.getElementById('offlineTitle')
  var offlineText = document.getElementById('offlineText')

  function saved(key, fallback) {
    try {
      var value = window.localStorage.getItem(key)
      return value === null ? fallback : value
    } catch (err) { return fallback }
  }
  function remember(key, value) {
    try {
      if (value === null) window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, value)
    } catch (err) { /* 隐私模式 / 配额满:记不住就算了 */ }
  }
  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  }
  function pretty(value) {
    if (typeof value === 'string') return value
    try { return JSON.stringify(value, null, 2) || String(value) } catch (err) { return String(value) }
  }
  function bytes(n) {
    if (n < 1024) return n + ' B'
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' kB'
    return (n / 1024 / 1024).toFixed(1) + ' MB'
  }
  function timeOf(ms) {
    var date = new Date(ms)
    var today = new Date()
    var clock = date.toLocaleTimeString('zh-CN', { hour12: false })
    if (date.toDateString() === today.toDateString()) return clock
    return (date.getMonth() + 1) + '/' + date.getDate() + ' ' + clock
  }
  function protocolName(p) { return p === 'openai-chat' ? 'OpenAI Chat' : 'Anthropic Messages' }
  function protocolShort(p) { return p === 'openai-chat' ? 'OpenAI' : 'Anthropic' }
  function roleClass(role) {
    if (role === 'user' || role === 'assistant' || role === 'system' || role === 'developer' || role === 'tool' || role === 'function') return 'role-' + role
    return 'role-unknown'
  }
  function setStatus(kind, text) {
    statusDot.className = 'dot' + (kind === 'ok' ? '' : kind === 'err' ? ' err' : ' off')
    statusText.textContent = text
  }
  function showOffline(title, text) {
    offlineTitle.textContent = title
    offlineText.textContent = text
    offline.hidden = false
  }
  function hideOffline() { offline.hidden = true }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text)
    var area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    try { document.execCommand('copy') } catch (err) { /* 剪贴板被拒就算了 */ }
    document.body.removeChild(area)
    return Promise.resolve()
  }
  function flash(button) {
    var old = button.textContent
    button.textContent = '已复制'
    setTimeout(function () { button.textContent = old }, 1200)
  }

  function renderState() {
    openaiUrl.textContent = state.openaiBaseUrl || '—'
    anthropicUrl.textContent = state.anthropicBaseUrl || '—'
    countPill.textContent = String(state.captures.length)
    listEmpty.hidden = state.captures.length > 0
    if (state.error) setStatus('err', '监听失败:' + state.error)
    else if (!state.running) setStatus('off', '未在监听')
    else setStatus('ok', '运行中 · 127.0.0.1:' + (state.baseUrl ? state.baseUrl.split(':').pop() : '?'))
    renderList()
  }

  function renderList() {
    var html = ''
    for (var i = 0; i < state.captures.length; i++) {
      var c = state.captures[i]
      html += '<button class="item' + (c.id === selected ? ' active' : '') + '" type="button" data-id="' + esc(c.id) + '">'
        + '<div class="item-top"><span class="badge ' + esc(c.protocol) + '">' + esc(protocolShort(c.protocol)) + '</span><span class="time">' + esc(timeOf(c.at)) + '</span></div>'
        + '<div class="item-model">' + esc(c.model) + '</div>'
        + '<div class="item-preview">' + esc(c.systemPreview || '(没有 system)') + '</div>'
        + '<div class="item-stats"><span>' + c.messageCount + ' 条消息</span><span>' + c.toolCount + ' 个工具</span>' + (c.stream ? '<span class="stream">流式</span>' : '') + '</div>'
        + '</button>'
    }
    listEl.innerHTML = html
  }

  function chooseNewest() {
    if (state.captures.length === 0) return null
    return state.captures[0].id
  }

  function syncSelection() {
    if (selected && state.captures.some(function (c) { return c.id === selected })) return
    var newest = chooseNewest()
    if (newest !== selected) {
      selected = newest
      current = null
      detailSignature = ''
      remember(STORAGE_SELECTED, selected)
      renderList()
      if (selected) void fetchCapture(selected)
      else renderDetail()
    }
  }

  async function refresh(force) {
    try {
      var res = await fetch('/__api-spy/state', { cache: 'no-store' })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      state = await res.json()
      failures = 0
      hideOffline()
      renderState()
      syncSelection()
      if (force) {
        if (selected) await fetchCapture(selected)
        else renderDetail()
      }
    } catch (err) {
      failures += 1
      if (failures >= 2 && !paused) {
        setStatus('off', '连接已断开')
        showOffline('连接已断开', '观测台可能已经被暂停,或后端已经退出。要重新打开,去「设置 → 扩展 → API 观测台」把开关打开。')
      }
    }
  }

  async function fetchCapture(id) {
    try {
      var res = await fetch('/__api-spy/captures/' + encodeURIComponent(id), { cache: 'no-store' })
      if (!res.ok) {
        if (res.status === 404) { current = null; renderDetail(); return }
        throw new Error('HTTP ' + res.status)
      }
      var capture = await res.json()
      if (selected !== id) return
      current = capture
      renderDetail()
    } catch (err) {
      /* 下一拍再试 */
    }
  }

  function tabLabel(def) {
    if (!current || !def[2]) return def[1]
    if (def[2] === 'system') return def[1] + '<span class="n">' + current.systemChars + ' 字符</span>'
    if (def[2] === 'tools') return def[1] + '<span class="n">' + current.toolCount + '</span>'
    if (def[2] === 'messages') return def[1] + '<span class="n">' + current.messageCount + '</span>'
    return def[1]
  }

  function renderDetail() {
    if (!current) {
      detailBody.hidden = true
      detailEmpty.hidden = false
      detailSignature = ''
      return
    }
    detailEmpty.hidden = true
    detailBody.hidden = false
    var signature = current.id + '|' + tab
    if (signature === detailSignature) { renderTab(); return }
    detailSignature = signature
    var head = '<div class="detail-head">'
      + '<div class="detail-title"><span class="badge ' + esc(current.protocol) + '">' + esc(protocolShort(current.protocol)) + '</span><h2>' + esc(current.model) + '</h2></div>'
      + '<div class="meta"><span><b>' + esc(timeOf(current.at)) + '</b></span><span>' + current.messageCount + ' 条消息</span><span>' + current.toolCount + ' 个工具</span><span>System ' + current.systemChars.toLocaleString() + ' 字符</span><span>' + bytes(current.requestBytes) + '</span>' + (current.stream ? '<span>流式请求</span>' : '') + '</div>'
      + '</div>'
    var tabs = '<div class="tabs">'
    for (var i = 0; i < TABS.length; i++) {
      tabs += '<button class="tab' + (TABS[i][0] === tab ? ' active' : '') + '" type="button" data-tab="' + TABS[i][0] + '">' + tabLabel(TABS[i]) + '</button>'
    }
    tabs += '</div><div class="tab-body" id="tabBody"></div>'
    detailBody.innerHTML = head + tabs
    renderTab()
    detailEl.scrollTop = 0
  }

  function renderTab() {
    var body = document.getElementById('tabBody')
    if (!body || !current) return
    if (tab === 'system') body.innerHTML = renderSystem()
    else if (tab === 'tools') body.innerHTML = renderTools()
    else if (tab === 'messages') body.innerHTML = renderMessages()
    else if (tab === 'raw') body.innerHTML = renderRaw()
    else body.innerHTML = renderOverview()
  }

  function renderOverview() {
    var rows = [
      ['协议', protocolName(current.protocol)],
      ['模型', current.model],
      ['时间', timeOf(current.at)],
      ['流式', current.stream ? '是' : '否'],
      ['消息', String(current.messageCount)],
      ['工具', String(current.toolCount)],
      ['System', current.systemChars.toLocaleString() + ' 字符'],
      ['请求体', bytes(current.requestBytes)]
    ]
    var html = '<div class="stats">'
    for (var i = 0; i < rows.length; i++) {
      html += '<div class="stat"><div class="k">' + esc(rows[i][0]) + '</div><div class="v">' + esc(rows[i][1]) + '</div></div>'
    }
    html += '</div>'
    html += '<div class="card"><div class="card-head">客户端的地址</div><div class="card-body">'
      + '<div style="display:flex;flex-direction:column;gap:8px">'
      + '<div class="hint">OpenAI SDK:<code class="kbd">base_url = ' + esc(state.openaiBaseUrl || '—') + '</code></div>'
      + '<div class="hint">Anthropic SDK:<code class="kbd">base_url = ' + esc(state.anthropicBaseUrl || '—') + '</code></div>'
      + '</div></div></div>'
    var names = Object.keys(current.headers || {})
    if (names.length > 0) {
      html += '<div class="card"><div class="card-head">请求头(只记不敏感的那几格)</div><div class="card-body">'
        + '<div style="display:flex;flex-direction:column;gap:6px">'
      for (var j = 0; j < names.length; j++) {
        html += '<div class="hint"><code class="kbd">' + esc(names[j]) + '</code> ' + esc(current.headers[names[j]]) + '</div>'
      }
      html += '</div></div></div>'
    }
    html += '<div class="card"><div class="card-head">它不做什么</div><div class="card-body hint">不转发给真服务商、不改写请求、不校验 key。回答是一句固定的「已记录」,目的只是让客户端这一轮正常收场,把发出去的东西留在这里。抓到的请求会落在这台机器上,重启后端还在;点右上「清空」才会删。</div></div>'
    return html
  }

  function renderSystem() {
    if (!current.system) return '<div class="empty-inline">这次请求没有 system 提示词。</div>'
    return '<div class="prompt-box"><div class="prompt-bar"><span>System Prompt</span><span class="spacer"></span><span class="hint">' + current.systemChars.toLocaleString() + ' 字符</span><button class="copy" type="button" data-copy="systemPre">复制</button></div>'
      + '<pre id="systemPre">' + esc(current.system) + '</pre></div>'
  }

  function renderTools() {
    if (current.tools.length === 0) return '<div class="empty-inline">这次请求没有 tools。</div>'
    var html = ''
    for (var i = 0; i < current.tools.length; i++) {
      var tool = current.tools[i]
      var schema = prettifySchema(tool.inputSchema)
      var id = 'schema-' + i
      html += '<article class="tool">'
        + '<div class="tool-head"><span class="tool-index">' + String(i + 1).padStart(2, '0') + '</span><h3>' + esc(tool.name) + '</h3><span style="flex:1"></span><button class="copy" type="button" data-copy="' + id + '">复制 schema</button></div>'
        + (tool.description ? '<p class="tool-desc">' + esc(tool.description) + '</p>' : '<p class="tool-desc" style="color:var(--text-3)">(没有描述)</p>')
        + '<details><summary>参数 schema</summary><pre id="' + id + '">' + esc(schema) + '</pre></details>'
        + '</article>'
    }
    return html
  }

  function prettifySchema(value) {
    if (value === null || value === undefined) return '(没有参数 schema)'
    return pretty(value)
  }

  function renderMessages() {
    if (current.messages.length === 0) return '<div class="empty-inline">这次请求没有 messages。</div>'
    var html = '<div class="msgs">'
    for (var i = 0; i < current.messages.length; i++) {
      var message = current.messages[i]
      html += '<article class="msg"><header><span class="role ' + roleClass(message.role) + '">' + esc(message.role) + '</span><span class="idx">#' + (i + 1) + '</span></header>'
        + '<div class="blocks">' + renderBlocks(message.blocks || []) + '</div></article>'
    }
    return html + '</div>'
  }

  function renderBlocks(blocks) {
    if (blocks.length === 0) return '<div class="empty-inline" style="padding:8px">(空)</div>'
    var html = ''
    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i]
      if (block.kind === 'text') {
        html += '<div class="block text">' + esc(block.text || '') + '</div>'
      } else if (block.kind === 'image') {
        html += '<div class="block image"><span class="chip">图片</span><span>' + esc(block.detail || 'image') + '</span></div>'
      } else if (block.kind === 'tool_use') {
        html += '<div class="block tool-use"><div class="block-head"><span class="chip tool">tool_use</span><b>' + esc(block.name || '(没有工具名)') + '</b><code>' + esc(block.id || '') + '</code></div><pre>' + esc(pretty(block.json)) + '</pre></div>'
      } else if (block.kind === 'tool_result') {
        html += '<div class="block tool-result"><div class="block-head"><span class="chip">tool_result</span><code>' + esc(block.id || '') + '</code>' + (block.detail ? '<span class="chip warn">' + esc(block.detail) + '</span>' : '') + '</div><pre>' + esc(block.text || pretty(block.json)) + '</pre></div>'
      } else if (block.kind === 'thinking') {
        html += '<div class="block thinking"><div class="block-head"><span class="chip">thinking</span></div><pre>' + esc(block.text || pretty(block.json)) + '</pre></div>'
      } else {
        html += '<div class="block other"><div class="block-head"><span class="chip">other</span></div><pre>' + esc(pretty(block.json)) + '</pre></div>'
      }
    }
    return html
  }

  function renderRaw() {
    var shown = current.raw
    try { shown = JSON.stringify(JSON.parse(current.raw), null, 2) } catch (err) { /* 截断的 JSON 解析不了,原样显示 */ }
    return '<div class="prompt-box"><div class="prompt-bar"><span>请求体 JSON</span><span class="spacer"></span>' + (current.rawTruncated ? '<span class="hint" style="color:#e3b778">已截断</span>' : '') + '<button class="copy" type="button" data-copy="rawPre">复制</button></div>'
      + '<pre id="rawPre">' + esc(shown) + '</pre></div>'
  }

  listEl.addEventListener('click', function (event) {
    var button = event.target.closest('.item')
    if (!button) return
    var id = button.getAttribute('data-id')
    if (!id || id === selected) return
    selected = id
    current = null
    detailSignature = ''
    remember(STORAGE_SELECTED, id)
    renderList()
    detailBody.hidden = true
    detailEmpty.hidden = false
    void fetchCapture(id)
  })

  detailBody.addEventListener('click', function (event) {
    var tabButton = event.target.closest('[data-tab]')
    if (tabButton) {
      tab = tabButton.getAttribute('data-tab')
      remember(STORAGE_TAB, tab)
      detailSignature = ''
      renderDetail()
      return
    }
    var copyButton = event.target.closest('[data-copy]')
    if (copyButton) {
      var target = document.getElementById(copyButton.getAttribute('data-copy'))
      if (target) {
        void copyText(target.textContent || '').then(function () { flash(copyButton) })
      }
    }
  })

  document.querySelectorAll('[data-copy-url]').forEach(function (button) {
    button.addEventListener('click', function () {
      var url = button.getAttribute('data-copy-url') === 'openai' ? state.openaiBaseUrl : state.anthropicBaseUrl
      if (!url) return
      void copyText(url).then(function () { flash(button) })
    })
  })

  document.getElementById('refreshBtn').addEventListener('click', function () { void refresh(true) })

  document.getElementById('clearBtn').addEventListener('click', async function () {
    if (!window.confirm('清空已经抓到的请求?')) return
    try {
      await fetch('/__api-spy/clear', { method: 'POST' })
    } catch (err) { /* 下一拍会显示断开 */ }
    selected = null
    current = null
    detailSignature = ''
    remember(STORAGE_SELECTED, null)
    await refresh(true)
  })

  document.getElementById('pauseBtn').addEventListener('click', async function () {
    paused = true
    if (pollTimer !== null) { clearInterval(pollTimer); pollTimer = null }
    setStatus('off', '已暂停')
    showOffline('已暂停', '抓包口已经关掉。要重新打开,去「设置 → 扩展 → API 观测台」把开关打开,再回到这个地址。')
    try {
      await fetch('/__api-spy/enabled', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: false })
      })
    } catch (err) { /* 服务会先应答再关,断掉也正常 */ }
  })

  document.addEventListener('visibilitychange', function () {
    if (document.hidden || paused) return
    void refresh(false)
  })

  void refresh(true)
  pollTimer = setInterval(function () { if (!paused) void refresh(false) }, 1200)
})()
</script>
</body>
</html>`
