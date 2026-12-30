/**
 * agent 浏览器读页面的那段页内脚本,以及把它的返回值收成契约形状(`BrowserPage`)。
 *
 * 第一期只读:正文按 `innerText` 分行(与 `readText` 同一条判据,看得见的才算,输入框里的值不读),
 * 链接与可操作元素各带一个编号(`data-onething-ref`,同一页上重读编号不变,第二期按编号点击)。
 * 零 electron import:脚本是字符串,收形是纯函数,单测量得到。
 */

/** 逐格对着 `packages/contract/browser.ts` 的 `browserPageSchema`(旧世界不引新世界,所以抄一份)。 */
export interface BrowserPage {
  readonly url: string
  readonly title: string
  readonly lines: string[]
  readonly links: { readonly ref: string; readonly text: string; readonly href: string }[]
  readonly controls: { readonly ref: string; readonly role: string; readonly name: string }[]
  readonly atEnd: boolean
}

export const AGENT_PAGE_MAX_CHARS = 400_000
export const AGENT_LIST_MAX = 300
export const AGENT_SCROLL_SETTLE_MS = 1_200

export const READ_PAGE_SCRIPT = `(() => {
  const MAX_CHARS = ${AGENT_PAGE_MAX_CHARS};
  const LIST_MAX = ${AGENT_LIST_MAX};
  const visible = (el) => typeof el.checkVisibility === 'function' ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : true;
  const refOf = (el) => {
    let ref = el.getAttribute('data-onething-ref');
    if (!ref) {
      window.__onethingRefSeq = (window.__onethingRefSeq || 0) + 1;
      ref = 'e' + window.__onethingRefSeq;
      el.setAttribute('data-onething-ref', ref);
    }
    return ref;
  };
  const squeeze = (text) => String(text || '').replace(/\\s+/g, ' ').trim();
  const root = document.body || document.documentElement;
  const raw = root ? (root.innerText || '') : '';
  const lines = [];
  let chars = 0;
  for (const line of raw.split('\\n')) {
    const text = line.trim();
    if (!text) continue;
    chars += text.length + 1;
    if (chars > MAX_CHARS) break;
    lines.push(text);
  }
  const links = [];
  const seenLinks = new Set();
  for (const a of document.querySelectorAll('a[href]')) {
    if (links.length >= LIST_MAX) break;
    const href = a.href;
    if (!/^https?:/i.test(href) || !visible(a)) continue;
    const text = squeeze(a.innerText || a.getAttribute('aria-label') || a.title).slice(0, 120);
    const key = href + '\\u0000' + text;
    if (seenLinks.has(key)) continue;
    seenLinks.add(key);
    links.push({ ref: refOf(a), text, href });
  }
  const controls = [];
  const selector = 'button, input:not([type=hidden]), textarea, select, [role=button], [role=textbox], [role=checkbox], [role=tab], [role=menuitem], [contenteditable=true]';
  for (const el of document.querySelectorAll(selector)) {
    if (controls.length >= LIST_MAX) break;
    if (!visible(el)) continue;
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute('role') || (tag === 'input' ? 'input:' + (el.getAttribute('type') || 'text') : tag);
    const label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.title || (tag === 'button' || role === 'button' ? el.innerText : '');
    controls.push({ ref: refOf(el), role, name: squeeze(label).slice(0, 120) });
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
    controls: rowsOf(raw.controls).slice(0, AGENT_LIST_MAX).map(row => ({ ref: stringOf(row.ref), role: stringOf(row.role), name: stringOf(row.name) })),
    atEnd: raw.atEnd === true,
  }
}

// ── 第二期:按编号点击、输入、选择、按键 ──────────────────────────────────────────────
//
// 编号就是第一期读页面时写在元素上的 `data-onething-ref`。下面每段页内脚本都先按编号找元素,找不到答 `{ missing: true }`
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

/** 页内脚本共用的开头:按编号找元素、给元素编号。 */
const FIND_PRELUDE = `
  const byRef = (ref) => document.querySelector('[data-onething-ref="' + String(ref).replace(/["\\\\]/g, '') + '"]');
  const refOf = (el) => {
    let ref = el.getAttribute('data-onething-ref');
    if (!ref) {
      window.__onethingRefSeq = (window.__onethingRefSeq || 0) + 1;
      ref = 'e' + window.__onethingRefSeq;
      el.setAttribute('data-onething-ref', ref);
    }
    return ref;
  };
  const isEditable = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'textarea') return true;
    if (tag === 'input') return !/^(button|submit|reset|image|checkbox|radio|file|range|color|hidden)$/i.test(el.type || 'text');
    return el.isContentEditable === true || el.getAttribute('role') === 'textbox';
  };
`

/** 认支付页的判据:看得见的卡号 / 有效期 / 安全码输入框,或支付服务商的嵌入框。 */
export const PAYMENT_FIELD = /(card.?num|cardnumber|cc-?num|credit.?card|cvv|cvc|csc|security.?code|卡号|信用卡|安全码|有效期)/i
export const PAYMENT_FRAME = /(js\.stripe\.com|checkout\.stripe\.com|paypal\.com|braintreegateway|adyen|checkout\.com|alipay|tenpay|wx\.tenpay)/i

export function inspectScript(ref: string | null): string {
  return `(() => {${FIND_PRELUDE}
  const visible = (el) => typeof el.checkVisibility === 'function' ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : true;
  const squeeze = (text) => String(text || '').replace(/\\s+/g, ' ').trim();
  const wanted = ${JSON.stringify(ref)};
  let el = wanted === null ? document.activeElement : byRef(wanted);
  if (wanted !== null && !el) return { missing: true };
  if (wanted === null && (!el || el === document.body || el === document.documentElement)) el = null;
  const payField = new RegExp(${JSON.stringify(PAYMENT_FIELD.source)}, 'i');
  const payFrame = new RegExp(${JSON.stringify(PAYMENT_FRAME.source)}, 'i');
  let paymentPage = false;
  for (const input of document.querySelectorAll('input')) {
    if (!visible(input)) continue;
    const auto = (input.getAttribute('autocomplete') || '').toLowerCase();
    const said = [input.name, input.id, input.getAttribute('placeholder'), input.getAttribute('aria-label')].join(' ');
    if (/^cc-(number|csc|exp)/.test(auto) || payField.test(said)) { paymentPage = true; break; }
  }
  if (!paymentPage) for (const frame of document.querySelectorAll('iframe[src]')) {
    if (visible(frame) && payFrame.test(frame.src)) { paymentPage = true; break; }
  }
  if (el === null) return { element: null, paymentPage };
  const tag = el.tagName.toLowerCase();
  const inputType = tag === 'input' ? String(el.type || 'text').toLowerCase() : '';
  const role = el.getAttribute('role') || (tag === 'input' ? 'input:' + inputType : tag);
  const label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.title
    || (tag === 'input' && /^(submit|button|reset)$/.test(inputType) ? el.value : '')
    || (tag === 'input' || tag === 'textarea' || tag === 'select' ? (el.labels && el.labels[0] ? el.labels[0].innerText : '') : el.innerText);
  const form = el.form || el.closest('form');
  const buttonType = tag === 'button' ? String(el.getAttribute('type') || 'submit').toLowerCase() : '';
  const submits = (tag === 'button' && buttonType === 'submit' && !!form) || (tag === 'input' && /^(submit|image)$/.test(inputType));
  const auto = (el.getAttribute('autocomplete') || '').toLowerCase();
  const secret = inputType === 'password' || auto.includes('one-time-code') || auto.includes('current-password') || auto.includes('new-password');
  const pressed = el.getAttribute('aria-pressed') ?? el.getAttribute('aria-checked');
  const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
  const options = tag === 'select' ? Array.from(el.options).slice(0, 100).map((o) => squeeze(o.text)) : [];
  return { element: {
    ref: refOf(el), tag, role, name: squeeze(label).slice(0, 200), inputType,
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
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (hit && hit !== el && !el.contains(hit) && !(el.tagName === 'INPUT' && el.labels && Array.from(el.labels).some((l) => l.contains(hit)))) {
    return { covered: true };
  }
  window.__onethingClicked = false;
  if (window.__onethingProbe) window.removeEventListener('click', window.__onethingProbe, true);
  window.__onethingProbe = (event) => { if (event.target === el || el.contains(event.target)) window.__onethingClicked = true; };
  window.addEventListener('click', window.__onethingProbe, true);
  return { x, y };
})()`
}

export const CLICK_LANDED_SCRIPT = `(() => {
  const landed = window.__onethingClicked === true;
  if (window.__onethingProbe) window.removeEventListener('click', window.__onethingProbe, true);
  window.__onethingProbe = undefined;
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

/** 输入之前:滚过去、聚焦;replace 时把原有内容全选上(接着输入就替换掉它)。答输入前的值,用来核对输入生效没有。 */
export function focusScript(ref: string, replace: boolean): string {
  return `(() => {${FIND_PRELUDE}
  const el = byRef(${JSON.stringify(ref)});
  if (!el) return { missing: true };
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  el.focus();
  if (document.activeElement !== el && !el.contains(document.activeElement)) return { unfocused: true };
  const tag = el.tagName.toLowerCase();
  if (${replace ? 'true' : 'false'}) {
    if (tag === 'input' || tag === 'textarea') { try { el.select(); } catch (e) {} }
    else if (el.isContentEditable) { const range = document.createRange(); range.selectNodeContents(el); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); }
  } else if (tag === 'input' || tag === 'textarea') {
    try { const end = el.value.length; el.setSelectionRange(end, end); } catch (e) {}
  }
  return { value: tag === 'input' || tag === 'textarea' ? el.value : String(el.innerText || '') };
})()`
}

export function valueScript(ref: string): string {
  return `(() => {${FIND_PRELUDE}
  const el = byRef(${JSON.stringify(ref)});
  if (!el) return { missing: true };
  const tag = el.tagName.toLowerCase();
  return { value: tag === 'input' || tag === 'textarea' ? el.value : String(el.innerText || '') };
})()`
}

/** `insertText` 没落进去时的兜底:原生 setter + input / change 事件(React 这类受控输入框认这个);可编辑区用 execCommand。 */
export function scriptTypeScript(ref: string, text: string, replace: boolean): string {
  return `(() => {${FIND_PRELUDE}
  const el = byRef(${JSON.stringify(ref)});
  if (!el) return { missing: true };
  const text = ${JSON.stringify(text)};
  const tag = el.tagName.toLowerCase();
  el.focus();
  if (tag === 'input' || tag === 'textarea') {
    const proto = tag === 'input' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, (${replace ? 'true' : 'false'} ? '' : el.value) + text);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true };
  }
  document.execCommand('insertText', false, text);
  return { ok: true };
})()`
}

/** 下拉框按选项文字或 value 选;选上了发 input / change。 */
export function selectScript(ref: string, wanted: string): string {
  return `(() => {${FIND_PRELUDE}
  const el = byRef(${JSON.stringify(ref)});
  if (!el) return { missing: true };
  if (el.tagName.toLowerCase() !== 'select') return { notSelect: true };
  const wanted = ${JSON.stringify(wanted)}.trim().toLowerCase();
  const squeeze = (text) => String(text || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const options = Array.from(el.options);
  const option = options.find((o) => squeeze(o.text) === wanted) || options.find((o) => String(o.value).toLowerCase() === wanted) || options.find((o) => squeeze(o.text).includes(wanted));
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
