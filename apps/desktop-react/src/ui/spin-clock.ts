/**
 * **一个时钟,所有转圈**(2026-10-27,用户:「保证所有的正在运行的这个动画的进度是一样的」)。
 *
 * ── 为什么 CSS animation 做不到 ──────────────────────────────────────────
 * `animation: spin 1s linear infinite` 的计时起点是**这个元素挂载的那一刻**。两个
 * 转圈的元素挂载时刻差多少,它们的相位就差多少 —— 会话行的光弧、preview 里那颗小圈、
 * composer 那颗 spinner,屏幕上就是三个转速相同但**角度各不相同**的圈,挨在一起时
 * 看得清清楚楚。
 *
 * 负 `animation-delay` 也救不了:它只能把起点往前挪一个固定量,而每个元素的挂载时刻
 * 是它自己的,除非每个元素挂载时都用 JS 把 `-(performance.now() % D)` 写上去。
 *
 * ── 这一版怎么做 ────────────────────────────────────────────────────────
 * **把相位从 CSS 手里拿走**:一个 `requestAnimationFrame` 循环写
 * `--spin-angle`(0–360deg),所有转圈的元素都只 `rotate(var(--spin-angle))`。
 * 同一个变量、同一个时刻 → 相位天然一致,不依赖谁先挂载。
 *
 * 代价说清楚:这是个 JS 驱动的东西,不是纯 CSS 动画。
 *  · **只写在转圈的元素自己身上**(带 `data-spin` 的那几颗,通常 1–3 个),不写 `<html>`(2026-10-28):
 *    自定义属性会继承,写在根上等于每帧让全文档几千个节点重算样式 —— 实测 10 秒里样式重算占了 4.5 秒、
 *    渲染进程 CPU 常年 100% 以上(当时渲染进程原生内存冲到 6.6G,疑与此有关)。转圈的元素要带上 `data-spin` 属性才转;
 *  · `prefers-reduced-motion: reduce` 时**不进循环** —— 角度停在 0,圈不转
 *    (与 CSS 那几处 `animation: none` 同一条规矩:安静不等于坏掉);
 *  · 页面不可见(`hidden`)时也停,后台标签不该烧 rAF。
 */

/** 一圈多快。用户 2026-10-27 定:`--dur-spin` 从 700ms 改成 1000ms 之后,这里跟着它。 */
const TURN_MS = 1000

const ANGLE_PROPERTY = '--spin-angle'

/** 转圈的元素带这个属性,时钟只往它们身上写角度。 */
const SPIN_SELECTOR = '[data-spin]'

let frame: number | null = null
let startedAt = 0

function tick(now: number): void {
  const angle = ((now - startedAt) / TURN_MS) * 360
  const value = `${angle % 360}deg`
  for (const el of document.querySelectorAll<HTMLElement>(SPIN_SELECTOR)) el.style.setProperty(ANGLE_PROPERTY, value)
  frame = requestAnimationFrame(tick)
}

function stop(): void {
  if (frame !== null) cancelAnimationFrame(frame)
  frame = null
}

function start(): void {
  if (frame !== null) return
  startedAt = performance.now()
  frame = requestAnimationFrame(tick)
}

const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

let stopLoop: (() => void) | null = null

/**
 * 起这个时钟。**幂等**:第二次调用拿到的是同一个停止函数。
 *
 * 谁调它:外壳起来那一步(`main.tsx`)—— 转圈的元素只管读变量,不该各自管时钟。
 */
export function startSpinClock(): () => void {
  if (stopLoop) return stopLoop

  const sync = (): void => {
    if (reducedMotion() || document.hidden) stop()
    else start()
  }
  sync()

  const onVisibility = (): void => sync()
  document.addEventListener('visibilitychange', onVisibility)

  const media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
  media?.addEventListener?.('change', sync)

  stopLoop = () => {
    stop()
    document.removeEventListener('visibilitychange', onVisibility)
    media?.removeEventListener?.('change', sync)
    stopLoop = null
  }
  return stopLoop
}
