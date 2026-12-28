import type { ComputerScreenPointer } from '@shared/contracts/client-action'

/**
 * **真屏幕上 onething 的鼠标**(电脑操控第四期,设置 computer.screenCursor,缺省关;设计选择 4 的「第四期再加成设置项」)。
 *
 * 操控画面里本来就画着 onething 自己的鼠标;开了这一项,主进程另在真屏幕上被操控那扇窗口的位置画一只:
 * 一扇透明、点不着(`setIgnoreMouseEvents`)、不抢焦点(`focusable: false` + `showInactive`)、不进截图
 * (`setContentProtection`)的置顶窗口,铺满那块屏。只是画:真鼠标不动,也不往任何 app 发事件。
 *
 * ── 谁说画什么 ───────────────────────────────────────────────────────────
 * 渲染层跟着信号 computer.activity,把每一步的作用点(按帧几何换成屏幕点)经 client action `computerPointer` 交过来;
 * 没人占着电脑、或关了这一项时交 `null`,这里淡出、稍后藏起窗口。屏幕点的原点在主屏左上角,和 Electron 的 `screen`
 * 坐标同一套(macOS 上就是全局坐标),所以只要挑出那一点所在的那块屏,减掉它的左上角。
 *
 * ── 不用的东西 ───────────────────────────────────────────────────────────
 * 不调 `setVisibleOnAllWorkspaces`:Electron 在 macOS 上每调一次就把整个 onething 的进程类型来回换一次,
 * 会话窗口跟着被藏一下(第三期独立小窗口踩过,12-27 用户实测)。代价是你切到别的桌面空间时看不到这只鼠标。
 *
 * 零 electron import:造窗与挑屏由 `main.ts` 以端口注入,判词在 vitest(node)里跑得起来。
 */

export interface ScreenRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** 画在那扇透明窗口里的一帧:坐标已经减掉了那块屏的左上角。`seq` 每次加一,同一个位置连点两下也重画波纹。 */
export interface ScreenPointerDrawing extends Omit<ComputerScreenPointer, 'to'> {
  readonly to: { readonly x: number; readonly y: number } | null
  readonly seq: number
}

export interface ScreenPointerOverlay {
  setBounds(bounds: ScreenRect): void
  showInactive(): void
  hide(): void
  draw(drawing: ScreenPointerDrawing | null): void
  destroy(): void
}

export interface ComputerScreenPointerPorts {
  /** 这一点所在(或最近)的那块屏的范围(屏幕点)。 */
  displayAt(point: { readonly x: number; readonly y: number }): ScreenRect
  createOverlay(bounds: ScreenRect): ScreenPointerOverlay
  setTimeout(run: () => void, ms: number): () => void
}

/** 收起时先淡出,这么久之后再藏窗口。 */
export const SCREEN_POINTER_HIDE_DELAY_MS = 400

export class ComputerScreenPointerHost {
  #overlay: ScreenPointerOverlay | null = null
  #bounds: ScreenRect | null = null
  #visible = false
  #seq = 0
  #cancelHide: (() => void) | null = null

  constructor(private readonly ports: ComputerScreenPointerPorts) {}

  get visible(): boolean {
    return this.#visible
  }

  update(pointer: ComputerScreenPointer | null): void {
    if (pointer === null) {
      this.#retire()
      return
    }
    this.#cancelHide?.()
    this.#cancelHide = null
    const bounds = this.ports.displayAt(pointer)
    if (this.#overlay === null) {
      this.#overlay = this.ports.createOverlay(bounds)
      this.#bounds = bounds
    } else if (!sameRect(this.#bounds, bounds)) {
      this.#overlay.setBounds(bounds)
      this.#bounds = bounds
    }
    this.#seq += 1
    const shift = (point: { readonly x: number; readonly y: number }) => ({ x: point.x - bounds.x, y: point.y - bounds.y })
    this.#overlay.draw({ ...pointer, ...shift(pointer), to: pointer.to === null ? null : shift(pointer.to), seq: this.#seq })
    if (!this.#visible) {
      this.#overlay.showInactive()
      this.#visible = true
    }
  }

  dispose(): void {
    this.#cancelHide?.()
    this.#cancelHide = null
    this.#overlay?.destroy()
    this.#overlay = null
    this.#visible = false
  }

  #retire(): void {
    if (this.#overlay === null || !this.#visible || this.#cancelHide !== null) return
    this.#overlay.draw(null)
    this.#cancelHide = this.ports.setTimeout(() => {
      this.#cancelHide = null
      this.#overlay?.hide()
      this.#visible = false
    }, SCREEN_POINTER_HIDE_DELAY_MS)
  }
}

function sameRect(a: ScreenRect | null, b: ScreenRect): boolean {
  return a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

/**
 * 那扇透明窗口里的页面:一枚强调色的箭头(与操控画面里那只同一个形状)带「onething」小标签,滑过去 300ms,
 * 点击一圈波纹(双击两圈、右键换色)、输入 / 按键冒气泡、滚动画箭头、拖拽画虚线;等你确认时换橙色。
 * 主进程用 `executeJavaScript('window.__pointer(<JSON>)')` 画每一帧;字只经 textContent 写进去,不当 HTML 解析。
 */
export const SCREEN_POINTER_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;pointer-events:none;font:11px -apple-system,BlinkMacSystemFont,system-ui,sans-serif}
#c{position:absolute;left:0;top:0;opacity:0;transform:translate(-200px,-200px);transition:transform 300ms cubic-bezier(.2,.7,.2,1),opacity 200ms}
#c.on{opacity:1}
#g{width:22px;height:22px;display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))}
#g path{fill:#2f6fed;stroke:#fff;stroke-width:1.5;stroke-linejoin:round}
#c.ask #g path{fill:#e8890c}
#t{position:absolute;left:18px;top:18px;padding:1px 6px;border-radius:8px;background:#2f6fed;color:#fff;font-size:10px;white-space:nowrap}
#c.ask #t{background:#e8890c}
.r{position:absolute;left:-14px;top:-14px;width:28px;height:28px;box-sizing:border-box;border-radius:50%;border:2px solid #2f6fed;opacity:0;animation:r 600ms ease-out 300ms forwards}
.r.s{border-color:#c2410c}
.r.l{animation-delay:450ms}
@keyframes r{from{transform:scale(.3);opacity:1}to{transform:scale(1.7);opacity:0}}
#b{position:absolute;left:22px;top:-24px;max-width:260px;padding:3px 8px;border-radius:8px;background:rgba(20,20,20,.86);color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:none}
#a{position:absolute;left:-22px;top:-4px;font-size:18px;line-height:1;color:#2f6fed;display:none}
#l{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible}
#l line{stroke:#2f6fed;stroke-width:2;stroke-dasharray:5 4}
#l circle{fill:#2f6fed}
</style></head><body><svg id="l"></svg><div id="c"><svg id="g" viewBox="0 0 24 24"><path d="M3 2 L20 11 L12.5 13 L9 21 Z"/></svg><span id="t">onething</span><span id="b"></span><span id="a"></span><div id="rs"></div></div><script>
(function(){
var c=document.getElementById('c'),b=document.getElementById('b'),a=document.getElementById('a'),rs=document.getElementById('rs'),l=document.getElementById('l');
var NS='http://www.w3.org/2000/svg',ARROWS={up:'\\u2191',down:'\\u2193',left:'\\u2190',right:'\\u2192'};
function ring(late,secondary){var r=document.createElement('span');r.className='r'+(late?' l':'')+(secondary?' s':'');rs.appendChild(r);}
window.__pointer=function(s){
  while(rs.firstChild)rs.removeChild(rs.firstChild);
  while(l.firstChild)l.removeChild(l.firstChild);
  if(!s){c.classList.remove('on');return;}
  c.classList.add('on');
  c.classList.toggle('ask',!!s.asking);
  c.style.transform='translate('+s.x+'px,'+s.y+'px)';
  b.textContent=s.text||'';b.style.display=s.text?'block':'none';
  a.textContent=(s.direction&&ARROWS[s.direction])||'';a.style.display=s.direction?'block':'none';
  if(!s.asking&&(s.mark==='click'||s.mark==='double'||s.mark==='secondary')){ring(false,s.mark==='secondary');if(s.mark==='double')ring(true,false);}
  if(s.mark==='drag'&&s.to){var line=document.createElementNS(NS,'line');line.setAttribute('x1',s.x);line.setAttribute('y1',s.y);line.setAttribute('x2',s.to.x);line.setAttribute('y2',s.to.y);l.appendChild(line);var dot=document.createElementNS(NS,'circle');dot.setAttribute('cx',s.to.x);dot.setAttribute('cy',s.to.y);dot.setAttribute('r','3');l.appendChild(dot);}
};
})();
</script></body></html>`
