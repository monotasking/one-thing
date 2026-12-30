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
