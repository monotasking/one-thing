/**
 * agent 浏览器读页面的那段页内脚本,以及把它的返回值收成契约形状(`BrowserPage`)。
 *
 * 第一期只读:正文按 `innerText` 分行(与 `readText` 同一条判据,看得见的才算,输入框里的值不读),
 * 链接与可操作元素各带一个编号(同一页上重读编号不变,第二期按编号点击)。
 * 01-01 起这些脚本**不在网页自己的 JavaScript 环境里跑**:主进程用 `executeJavaScriptInIsolatedWorld(AGENT_WORLD_ID, …)`
 * 把它们放进一个隔离环境。隔离环境与网页读写同一棵 DOM,但全局变量与内置函数各是各的:编号存在隔离环境的一张表里
 * (不再写 DOM 属性),网页查不到 `data-onething-ref` 一类的标记,也改写不了、记不到我们调的 `setAttribute` /
 * `addEventListener` / `focus` / `scrollBy`(云端 Electron 45 实测,脚本在任务笔记)。
 * 12-31 起可操作元素也找进打开着的 shadow DOM 与同源 iframe(编辑器常住在里面),名字补上 aria-labelledby、
 * data-placeholder 与旁边挨着的字,能输字的标出来;跨源 iframe 页内脚本够不着,照旧看不到。
 * 零 electron import:脚本是字符串,收形是纯函数,单测量得到。
 */

/** 逐格对着 `packages/contract/browser.ts` 的 `browserPageSchema`(旧世界不引新世界,所以抄一份)。 */
export interface BrowserPage {
  readonly url: string
  readonly title: string
  readonly lines: string[]
  readonly links: { readonly ref: string; readonly text: string; readonly href: string }[]
  readonly controls: { readonly ref: string; readonly role: string; readonly name: string; readonly editable: boolean }[]
  readonly atEnd: boolean
}

export const AGENT_PAGE_MAX_CHARS = 400_000
export const AGENT_LIST_MAX = 300
export const AGENT_SCROLL_SETTLE_MS = 1_200

/**
 * 页内脚本跑在哪个隔离环境里(Electron 的 world id)。0 是网页自己的,999 归 Electron 的 contextIsolation;
 * 随便挑一个别人不用的。同一个 id 在同一页上始终是同一个环境,所以编号表在两次调用之间留得住,换页就没了
 * (与网页自己的全局变量同一个寿命,旧的 `window.__onethingRefSeq` 也是这样)。
 */
export const AGENT_WORLD_ID = 1011

/** 往 shadow DOM 与同源 iframe 里找时最多看几处(防一页上几千个自定义元素拖慢一次读)。 */
export const AGENT_ROOTS_MAX = 400

/** 页内脚本共用的那一段:可见判据、编号、往深处找、真编辑区、名字。READ_PAGE_SCRIPT 与第二期的每段脚本都带它。 */
const DOM_PRELUDE = `
  const visible = (el) => typeof el.checkVisibility === 'function' ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : true;
  const squeeze = (text) => String(text || '').replace(/\\s+/g, ' ').trim();
  /* 编号表住在隔离环境的全局上:元素 → 编号、编号 → 元素(弱引用,元素被页面删了就放掉)。网页看不到这张表。 */
  const agentStore = globalThis.__agentRefs || (globalThis.__agentRefs = { seq: 0, byEl: new WeakMap(), byId: new Map(), probe: null, clicked: false });
  const refOf = (el) => {
    let ref = agentStore.byEl.get(el);
    if (!ref) {
      agentStore.seq += 1;
      ref = 'e' + agentStore.seq;
      agentStore.byEl.set(el, ref);
      agentStore.byId.set(ref, new WeakRef(el));
    }
    return ref;
  };
  /* 要找的范围:主页面、打开着的 shadow DOM、同源的 iframe(跨源的 iframe 页内脚本够不着)。 */
  const roots = () => {
    const out = [document];
    for (let i = 0; i < out.length && out.length < ${AGENT_ROOTS_MAX}; i++) {
      for (const el of out[i].querySelectorAll('*')) {
        if (el.shadowRoot) out.push(el.shadowRoot);
        if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
          try { const doc = el.contentDocument; if (doc && doc.documentElement) out.push(doc); } catch (e) {}
        }
      }
    }
    return out;
  };
  const deepAll = (selector, from) => {
    const list = [];
    for (const root of from || roots()) for (const el of root.querySelectorAll(selector)) list.push(el);
    return list;
  };
  /* iframe 里的元素:那扇 iframe 自己也得看得见。 */
  const shown = (el) => {
    if (!visible(el)) return false;
    let win = el.ownerDocument.defaultView;
    while (win && win !== window) {
      const frame = win.frameElement;
      if (!frame || !visible(frame)) return false;
      win = win.parent;
    }
    return true;
  };
  /* 页面把元素删掉(或整块重画)之后编号就失效:答 null,模型重新 read。 */
  const byRef = (ref) => {
    const held = agentStore.byId.get(String(ref));
    const el = held ? held.deref() : undefined;
    return el && el.isConnected ? el : null;
  };
  const TEXT_INPUT = /^(text|search|email|url|tel|number|password|date|datetime-local|month|week|time)$/i;
  /* contenteditable 写成 true、空值、plaintext-only 都算(属性在就算,写成 false 才不算)。 */
  const editorOn = (el) => {
    if (el.isContentEditable === true) return true;
    const said = el.getAttribute('contenteditable');
    return said !== null && said.toLowerCase() !== 'false';
  };
  const editableSelf = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'textarea') return !el.readOnly;
    if (tag === 'input') return TEXT_INPUT.test(el.type || 'text') && !el.readOnly;
    return editorOn(el);
  };
  const INNER_EDITOR = 'textarea, input:not([type]), input[type=text], input[type=search], input[type=email], input[type=url], input[type=tel], input[type=number], input[type=password], [contenteditable]:not([contenteditable=false])';
  /* 真正能写字的那一层:有的「输入框」(role=textbox 的外壳、编辑器的 iframe)真编辑区在里面一层。 */
  const editTarget = (el) => {
    if (editableSelf(el)) return el;
    const inner = el.querySelector(INNER_EDITOR) || (el.shadowRoot ? el.shadowRoot.querySelector(INNER_EDITOR) : null);
    if (inner) return inner;
    if (el.tagName === 'IFRAME') {
      try {
        const doc = el.contentDocument;
        if (doc && doc.body && (doc.designMode === 'on' || doc.body.isContentEditable)) return doc.body;
        const found = doc ? doc.querySelector(INNER_EDITOR) : null;
        if (found) return found;
      } catch (e) {}
    }
    return el;
  };
  const isEditable = (el) => editableSelf(editTarget(el));
  /* 焦点一路追进 shadow DOM 与同源 iframe。 */
  const deepActive = () => {
    let el = document.activeElement;
    for (let i = 0; i < 20 && el; i++) {
      if (el.shadowRoot && el.shadowRoot.activeElement) { el = el.shadowRoot.activeElement; continue; }
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        try { const doc = el.contentDocument; if (doc && doc.activeElement) { el = doc.activeElement; continue; } } catch (e) {}
      }
      break;
    }
    return el;
  };
  const textOf = (el) => squeeze(el ? (el.innerText || el.textContent) : '');
  const labelledBy = (el) => {
    const ids = String(el.getAttribute('aria-labelledby') || '').split(/\\s+/).filter(Boolean);
    const root = el.getRootNode();
    return squeeze(ids.map((id) => { const target = (root.getElementById ? root.getElementById(id) : null) || el.ownerDocument.getElementById(id); return target ? textOf(target) : ''; }).join(' '));
  };
  /* 元素自己说的名字:aria-label、aria-labelledby、label、placeholder 一族、title、按钮或链接的字。 */
  const ownName = (el) => {
    const tag = el.tagName.toLowerCase();
    const type = tag === 'input' ? String(el.type || 'text').toLowerCase() : '';
    const field = tag === 'input' || tag === 'textarea' || tag === 'select';
    const said = el.getAttribute('aria-label') || labelledBy(el)
      || (field && el.labels && el.labels[0] ? textOf(el.labels[0]) : '')
      || el.getAttribute('placeholder') || el.getAttribute('aria-placeholder') || el.getAttribute('data-placeholder') || el.title
      || (tag === 'input' && /^(submit|button|reset)$/.test(type) ? el.value : '')
      || (!field && !el.isContentEditable ? textOf(el) : '');
    return squeeze(said);
  };
  /* 没有名字时看它前面挨着的几段字(表单里「字号」「标题」这类说明常常就写在旁边)。 */
  const nearText = (el) => {
    let node = el;
    for (let depth = 0; depth < 2 && node && node !== el.ownerDocument.body; depth++) {
      let sibling = node.previousElementSibling;
      for (let n = 0; sibling && n < 3; n++, sibling = sibling.previousElementSibling) {
        const text = textOf(sibling);
        if (text && text.length <= 40) return text;
      }
      node = node.parentElement;
    }
    return '';
  };
`

export const READ_PAGE_SCRIPT = `(() => {${DOM_PRELUDE}
  const MAX_CHARS = ${AGENT_PAGE_MAX_CHARS};
  const LIST_MAX = ${AGENT_LIST_MAX};
  const all = roots();
  const lines = [];
  let chars = 0;
  /* 正文:主页面,再加同源 iframe 里的(编辑器、嵌入的文章);shadow DOM 里的字 innerText 已经带上了。 */
  for (const root of all) {
    if (root.nodeType !== 9) continue;
    const body = root.body || root.documentElement;
    const raw = body ? (body.innerText || '') : '';
    for (const line of raw.split('\\n')) {
      const text = line.trim();
      if (!text) continue;
      chars += text.length + 1;
      if (chars > MAX_CHARS) break;
      lines.push(text);
    }
    if (chars > MAX_CHARS) break;
  }
  const links = [];
  const seenLinks = new Set();
  for (const a of deepAll('a[href]', all)) {
    if (links.length >= LIST_MAX) break;
    const href = a.href;
    if (!/^https?:/i.test(href) || !shown(a)) continue;
    const text = squeeze(a.innerText || a.getAttribute('aria-label') || a.title).slice(0, 120);
    const key = href + '\\u0000' + text;
    if (seenLinks.has(key)) continue;
    seenLinks.add(key);
    links.push({ ref: refOf(a), text, href });
  }
  const controls = [];
  const seen = new Set();
  const selector = 'button, input:not([type=hidden]), textarea, select, [role=button], [role=textbox], [role=searchbox], [role=combobox], [role=checkbox], [role=switch], [role=radio], [role=tab], [role=menuitem], [role=option], [contenteditable]:not([contenteditable=false])';
  const candidates = deepAll(selector, all);
  /* 设计模式的 iframe(富文本编辑器的正文区)没有 contenteditable 属性,单独收它的 body。 */
  for (const root of all) {
    if (root.nodeType === 9 && root !== document && root.body && (root.designMode === 'on' || root.body.isContentEditable)) candidates.push(root.body);
  }
  for (const el of candidates) {
    if (controls.length >= LIST_MAX) break;
    if (seen.has(el)) continue;
    seen.add(el);
    const tag = el.tagName.toLowerCase();
    const isFile = tag === 'input' && String(el.type).toLowerCase() === 'file';
    /* 选文件的框常常藏起来、由一个「上传」按钮代点;藏着也列出来,upload 可以直接对它。 */
    if (!isFile && !shown(el)) continue;
    /* 可编辑区里面一层又一层的 contenteditable 只列最外面那层。 */
    const isBody = el === el.ownerDocument.body;
    if (!isBody && el.isContentEditable && el.parentElement && el.parentElement.isContentEditable && el.parentElement !== el.ownerDocument.documentElement) continue;
    /* role=textbox 外壳里的那层编辑区不另列:外壳已经列了,往外壳里输就写进这一层。 */
    if (el.getAttribute('role') !== 'textbox' && el.parentElement && el.parentElement.closest('[role=textbox], [role=searchbox]')) continue;
    const editable = isEditable(el);
    const role = el.getAttribute('role') || (tag === 'input' ? 'input:' + (el.getAttribute('type') || 'text') : editorOn(el) ? 'editor' : tag);
    const frame = isBody ? el.ownerDocument.defaultView && el.ownerDocument.defaultView.frameElement : null;
    let name = ownName(el) || (frame ? ownName(frame) || nearText(frame) : '') || (editable || tag === 'select' ? nearText(el) : '');
    const target = editTarget(el);
    const secret = (target.tagName === 'INPUT' && String(target.type).toLowerCase() === 'password');
    if (editable && !secret) {
      const value = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ? target.value : textOf(target);
      if (squeeze(value)) name = (name ? name + ' ' : '') + '[已有内容:' + squeeze(value).slice(0, 40) + ']';
    }
    if (tag === 'select' && el.selectedOptions && el.selectedOptions[0]) name = (name ? name + ' ' : '') + '[当前:' + squeeze(el.selectedOptions[0].text).slice(0, 40) + ']';
    controls.push({ ref: refOf(el), role, name: squeeze(name).slice(0, 160), editable });
  }
  const scroller = document.scrollingElement || document.documentElement;
  const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= (scroller ? scroller.scrollHeight : 0) - 4;
  return { url: location.href, title: document.title || '', lines, links, controls, atEnd };
})()`

export function scrollScript(direction: 'down' | 'up'): string {
  const sign = direction === 'up' ? -1 : 1
  return `(() => { window.scrollBy({ top: ${sign} * Math.round(window.innerHeight * 0.85), behavior: 'instant' }); return true })()`
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function rowsOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null) : []
}

/** 页内脚本的返回值不受信:逐格收成契约形状,收不成就答 `null`。 */
export function pageFrom(value: unknown): BrowserPage | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  if (!Array.isArray(raw.lines)) return null
  return {
    url: stringOf(raw.url),
    title: stringOf(raw.title),
    lines: raw.lines.filter((line): line is string => typeof line === 'string'),
    links: rowsOf(raw.links).slice(0, AGENT_LIST_MAX).map(row => ({ ref: stringOf(row.ref), text: stringOf(row.text), href: stringOf(row.href) })),
    controls: rowsOf(raw.controls).slice(0, AGENT_LIST_MAX).map(row => ({ ref: stringOf(row.ref), role: stringOf(row.role), name: stringOf(row.name), editable: row.editable === true })),
    atEnd: raw.atEnd === true,
  }
}

// ── 第二期:按编号点击、输入、选择、按键 ──────────────────────────────────────────────
//
// 编号就是第一期读页面时记进隔离环境编号表的那一个。下面每段页内脚本都先按编号找元素,找不到答 `{ missing: true }`
// (页面变了,模型要重新 read)。真正的点击与输入由主进程经 `webContents.sendInputEvent` / `insertText` 发(网站看到的
// 是可信事件);页内脚本只做定位、聚焦、核对,以及核对不上时的兜底(`el.click()`、原生 setter + input 事件)。

/** 逐格对着 `packages/contract/browser.ts` 的 `browserElementSchema`。 */
export interface BrowserElement {
  readonly ref: string
  readonly tag: string
  readonly role: string
  readonly name: string
  readonly inputType: string
  readonly href: string | null
  readonly editable: boolean
  readonly secret: boolean
  readonly submits: boolean
  readonly inForm: boolean
  readonly pressed: string | null
  readonly disabled: boolean
  readonly options: string[]
  readonly paymentPage: boolean
}

/** 第二期每段脚本的开头:与读页面同一套找法(编号、shadow DOM、同源 iframe、真编辑区)。 */
const FIND_PRELUDE = DOM_PRELUDE

/** 认支付页的判据:看得见的卡号 / 有效期 / 安全码输入框,或支付服务商的嵌入框。 */
export const PAYMENT_FIELD = /(card.?num|cardnumber|cc-?num|credit.?card|cvv|cvc|csc|security.?code|卡号|信用卡|安全码|有效期)/i
export const PAYMENT_FRAME = /(js\.stripe\.com|checkout\.stripe\.com|paypal\.com|braintreegateway|adyen|checkout\.com|alipay|tenpay|wx\.tenpay)/i

export function inspectScript(ref: string | null): string {
  return `(() => {${FIND_PRELUDE}
  const wanted = ${JSON.stringify(ref)};
  let el = wanted === null ? deepActive() : byRef(wanted);
  if (wanted !== null && !el) return { missing: true };
  if (wanted === null && (!el || el === document.body || el === document.documentElement)) el = null;
  const payField = new RegExp(${JSON.stringify(PAYMENT_FIELD.source)}, 'i');
  const payFrame = new RegExp(${JSON.stringify(PAYMENT_FRAME.source)}, 'i');
  const everywhere = roots();
  let paymentPage = false;
  for (const input of deepAll('input', everywhere)) {
    if (!shown(input)) continue;
    const auto = (input.getAttribute('autocomplete') || '').toLowerCase();
    const said = [input.name, input.id, input.getAttribute('placeholder'), input.getAttribute('aria-label')].join(' ');
    if (/^cc-(number|csc|exp)/.test(auto) || payField.test(said)) { paymentPage = true; break; }
  }
  if (!paymentPage) for (const frame of deepAll('iframe[src]', everywhere)) {
    if (shown(frame) && payFrame.test(frame.src)) { paymentPage = true; break; }
  }
  if (el === null) return { element: null, paymentPage };
  const tag = el.tagName.toLowerCase();
  const inputType = tag === 'input' ? String(el.type || 'text').toLowerCase() : '';
  const role = el.getAttribute('role') || (tag === 'input' ? 'input:' + inputType : tag);
  const form = el.form || el.closest('form');
  const buttonType = tag === 'button' ? String(el.getAttribute('type') || 'submit').toLowerCase() : '';
  const submits = (tag === 'button' && buttonType === 'submit' && !!form) || (tag === 'input' && /^(submit|image)$/.test(inputType));
  const secretOf = (node) => {
    const auto = (node.getAttribute('autocomplete') || '').toLowerCase();
    return (node.tagName === 'INPUT' && String(node.type).toLowerCase() === 'password') || auto.includes('one-time-code') || auto.includes('current-password') || auto.includes('new-password');
  };
  const target = editTarget(el);
  const secret = secretOf(el) || secretOf(target);
  const pressed = el.getAttribute('aria-pressed') ?? el.getAttribute('aria-checked');
  const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
  const options = tag === 'select' ? Array.from(el.options).slice(0, 100).map((o) => squeeze(o.text)) : [];
  return { element: {
    ref: refOf(el), tag, role, name: ownName(el).slice(0, 200), inputType,
    href: tag === 'a' && el.href ? el.href : null,
    editable: isEditable(el), secret, submits, inForm: !!form, pressed: pressed === null ? null : String(pressed),
    disabled, options, paymentPage,
  }, paymentPage };
})()`
}

/**
 * 点之前:滚到视口中间、量出中心点、看那一点上是不是它自己(没被弹窗挡住),再挂一只「点到了没有」的探针。
 * 答的坐标是 CSS 像素,主进程乘缩放比再发鼠标事件。
 */
export function prepareClickScript(ref: string): string {
  return `(() => {${FIND_PRELUDE}
  const el = byRef(${JSON.stringify(ref)});
  if (!el) return { missing: true };
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return { hidden: true };
  let x = rect.left + rect.width / 2;
  let y = rect.top + rect.height / 2;
  /* 先在元素自己那一层(shadow DOM / iframe 的文档)里看这一点上是不是它。 */
  const own = el.getRootNode();
  const hitter = own && typeof own.elementFromPoint === 'function' ? own : el.ownerDocument;
  const hit = hitter.elementFromPoint(x, y);
  if (hit && hit !== el && !el.contains(hit) && !(hit.shadowRoot && hit.contains(el)) && !(el.tagName === 'INPUT' && el.labels && Array.from(el.labels).some((l) => l.contains(hit)))) {
    return { covered: true };
  }
  /* iframe 里的坐标换成整页的:一层层加上 iframe 自己在外面那一页上的位置。 */
  let win = el.ownerDocument.defaultView;
  while (win && win !== window) {
    const frame = win.frameElement;
    if (!frame) break;
    const box = frame.getBoundingClientRect();
    x += box.left + frame.clientLeft;
    y += box.top + frame.clientTop;
    win = win.parent;
  }
  const home = el.ownerDocument.defaultView || window;
  if (agentStore.probe) agentStore.probe.home.removeEventListener('click', agentStore.probe.fn, true);
  agentStore.clicked = false;
  const fn = (event) => { const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target]; if (path.includes(el)) agentStore.clicked = true; };
  home.addEventListener('click', fn, true);
  agentStore.probe = { home, fn };
  return { x, y };
})()`
}

export const CLICK_LANDED_SCRIPT = `(() => {
  const agentStore = globalThis.__agentRefs;
  if (!agentStore) return false;
  const landed = agentStore.clicked === true;
  if (agentStore.probe) agentStore.probe.home.removeEventListener('click', agentStore.probe.fn, true);
  agentStore.probe = null;
  return landed;
})()`

/** 真鼠标事件没落到元素上时的兜底:页内 `el.click()`(网站看到的是不可信事件,有的站点不认)。 */
export function scriptClickScript(ref: string): string {
  return `(() => {${FIND_PRELUDE}
  const el = byRef(${JSON.stringify(ref)});
  if (!el) return { missing: true };
  el.click();
  return { ok: true };
})()`
}

/**
 * 输入之前:找到真正能写字的那一层(外壳里面的编辑区、编辑器 iframe 的正文),滚过去、聚焦;replace 时把原有内容全选上
 * (接着输入就替换掉它)。答输入前的值,用来核对输入生效没有。
 */
export function focusScript(ref: string, replace: boolean): string {
  return `(() => {${FIND_PRELUDE}
  const found = byRef(${JSON.stringify(ref)});
  if (!found) return { missing: true };
  const el = editTarget(found);
  const doc = el.ownerDocument;
  const win = doc.defaultView || window;
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  if (win !== window) { try { win.focus(); } catch (e) {} }
  el.focus();
  const active = deepActive();
  if (active !== el && !el.contains(active)) return { unfocused: true };
  const tag = el.tagName.toLowerCase();
  if (${replace ? 'true' : 'false'}) {
    if (tag === 'input' || tag === 'textarea') { try { el.select(); } catch (e) {} }
    else if (editorOn(el)) { const range = doc.createRange(); range.selectNodeContents(el); const sel = win.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
  } else if (tag === 'input' || tag === 'textarea') {
    try { const end = el.value.length; el.setSelectionRange(end, end); } catch (e) {}
  } else if (editorOn(el)) {
    const range = doc.createRange(); range.selectNodeContents(el); range.collapse(false); const sel = win.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  }
  return { value: tag === 'input' || tag === 'textarea' ? el.value : String(el.innerText || '') };
})()`
}

export function valueScript(ref: string): string {
  return `(() => {${FIND_PRELUDE}
  const found = byRef(${JSON.stringify(ref)});
  if (!found) return { missing: true };
  const el = editTarget(found);
  const tag = el.tagName.toLowerCase();
  return { value: tag === 'input' || tag === 'textarea' ? el.value : String(el.innerText || '') };
})()`
}

/** `insertText` 没落进去时的兜底:原生 setter + input / change 事件(React 这类受控输入框认这个);可编辑区用 execCommand。 */
export function scriptTypeScript(ref: string, text: string, replace: boolean): string {
  return `(() => {${FIND_PRELUDE}
  const found = byRef(${JSON.stringify(ref)});
  if (!found) return { missing: true };
  const el = editTarget(found);
  const text = ${JSON.stringify(text)};
  const replace = ${replace ? 'true' : 'false'};
  const tag = el.tagName.toLowerCase();
  const doc = el.ownerDocument;
  const win = doc.defaultView || window;
  el.focus();
  if (tag === 'input' || tag === 'textarea') {
    const proto = tag === 'input' ? win.HTMLInputElement.prototype : win.HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, (replace ? '' : el.value) + text);
    el.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
    return { ok: true };
  }
  const range = doc.createRange();
  range.selectNodeContents(el);
  if (!replace) range.collapse(false);
  const sel = win.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  if (typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, text)) return { ok: true };
  /* execCommand 不在(或编辑器拦下了它):直接改字。富文本编辑器可能认不出这种改法,所以写完主进程还会核对。 */
  el.textContent = (replace ? '' : el.textContent) + text;
  el.dispatchEvent(new win.InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  return { ok: true };
})()`
}

/** 测试与隔离环境内部用:按编号找元素,原样交回。 */
export function elementScript(ref: string): string {
  return `(() => {${FIND_PRELUDE}
  return byRef(${JSON.stringify(ref)});
})()`
}

/**
 * upload 的第一步(隔离环境里跑):给编号指的元素挂一个**一次性**的属性,答有没有挂上。
 *
 * 调试协议的 `Runtime.evaluate` 跑在网页自己的环境里,够不着隔离环境的编号表,所以交接靠 DOM:属性名每次随机
 * (`data-v-` + 8 位十六进制,与 Vue 自己给元素挂的那一族同形),调试协议那一步找到元素就当场删掉,前后几毫秒。
 */
export function markScript(ref: string, attribute: string): string {
  return `(() => {${FIND_PRELUDE}
  const el = byRef(${JSON.stringify(ref)});
  if (!el) return false;
  el.setAttribute(${JSON.stringify(attribute)}, '');
  return true;
})()`
}

/**
 * upload 的第二步(调试协议 `Runtime.evaluate`,网页自己的环境):按那个一次性属性找元素(主页面、打开着的 shadow DOM、
 * 同源 iframe),**先删属性**再原样交回;找不到答 null。
 */
export function markedElementScript(attribute: string): string {
  const selector = JSON.stringify(`[${attribute}]`)
  const name = JSON.stringify(attribute)
  return `(() => {
  const out = [document];
  for (let i = 0; i < out.length && out.length < ${AGENT_ROOTS_MAX}; i++) {
    const hit = out[i].querySelector(${selector});
    if (hit) { hit.removeAttribute(${name}); return hit; }
    for (const el of out[i].querySelectorAll('*')) {
      if (el.shadowRoot) out.push(el.shadowRoot);
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        try { const doc = el.contentDocument; if (doc && doc.documentElement) out.push(doc); } catch (e) {}
      }
    }
  }
  return null;
})()`
}

/** 下拉框按选项文字或 value 选;选上了发 input / change。 */
export function selectScript(ref: string, wanted: string): string {
  return `(() => {${FIND_PRELUDE}
  const el = byRef(${JSON.stringify(ref)});
  if (!el) return { missing: true };
  if (el.tagName.toLowerCase() !== 'select') return { notSelect: true };
  const wanted = ${JSON.stringify(wanted)}.trim().toLowerCase();
  const norm = (text) => squeeze(text).toLowerCase();
  const options = Array.from(el.options);
  const option = options.find((o) => norm(o.text) === wanted) || options.find((o) => String(o.value).toLowerCase() === wanted) || options.find((o) => norm(o.text).includes(wanted));
  if (!option) return { noOption: true };
  el.focus();
  el.value = option.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, chosen: option.text };
})()`
}

/** inspect 的返回值不受信:收成契约形状。`missing` = 按编号找不到;`element: null` = key 没给编号、此刻也没有焦点。 */
export type Inspected = { readonly missing: true } | { readonly missing: false; readonly element: BrowserElement | null; readonly paymentPage: boolean }

export function inspectedFrom(value: unknown): Inspected | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  if (raw.missing === true) return { missing: true }
  if (raw.element === null) return { missing: false, element: null, paymentPage: raw.paymentPage === true }
  if (typeof raw.element !== 'object' || raw.element === undefined) return null
  const el = raw.element as Record<string, unknown>
  return {
    missing: false,
    paymentPage: raw.paymentPage === true,
    element: {
      ref: stringOf(el.ref),
      tag: stringOf(el.tag),
      role: stringOf(el.role),
      name: stringOf(el.name).slice(0, 200),
      inputType: stringOf(el.inputType),
      href: typeof el.href === 'string' ? el.href : null,
      editable: el.editable === true,
      secret: el.secret === true,
      submits: el.submits === true,
      inForm: el.inForm === true,
      pressed: typeof el.pressed === 'string' ? el.pressed : null,
      disabled: el.disabled === true,
      options: Array.isArray(el.options) ? el.options.filter((o): o is string => typeof o === 'string').slice(0, 100) : [],
      paymentPage: el.paymentPage === true,
    },
  }
}
