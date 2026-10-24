/**
 * **门的帧环境**(10-24 立):这一趟的窗落在哪块屏、那块屏报的刷新率、页面里 rAF 帧间隔的中位数。
 *
 * 起因是一次 A/B:`gate:next-chat-layout` 偶发红,两份产物分不出差别,真因是门的屏外窗被 macOS 挪到了用户一块
 * 30Hz 的外接屏上 —— rAF 帧间隔中位数 33.3ms,晚一个刷新点就是 50–66ms 的长帧,门量到的是那块屏。窗摆在哪由
 * `electron/gate-offscreen.ts` 管(挑 ≥ 60Hz 的屏);这里管**门自己记下环境、环境不够就不判**:
 *  · 屏与刷新率从主进程读(`app.evaluate`,与产品无关);窗没显示(只开 `ONETHING_GATE_HEADLESS` 的门)时
 *    `shown: false`,那时的节拍是 Chromium 给隐藏窗的,以 rAF 实测为准;
 *  · rAF 帧间隔在页里闲着量 `sampleMs`(缺省 1s),报中位数与 p90。中位数 > `FRAME_MEDIAN_LIMIT_MS`
 *    = 「环境不合格」:毫秒格不判(不是红,退出码 `ENVIRONMENT_UNQUALIFIED_EXIT`,与红的 1 分开)。
 *    只在**闲时**取样:流式那一段的中位数会被产品自己的长帧抬高,拿它判环境等于把产品的红判成「环境」。
 */

/** 帧间隔中位数超过它(≈ 50Hz 以下)就不判毫秒格。 */
export const FRAME_MEDIAN_LIMIT_MS = 20

/** 「环境不合格,不判」的退出码(红是 1,用法错是 2)。 */
export const ENVIRONMENT_UNQUALIFIED_EXIT = 3

export async function readFrameEnvironment(app, page, { sampleMs = 1000 } = {}) {
  const placement = await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
    const primaryId = screen.getPrimaryDisplay().id
    const describe = (d) => ({ id: d.id, label: d.label, hz: d.displayFrequency, primary: d.id === primaryId, bounds: d.bounds, scale: d.scaleFactor })
    const bounds = win?.getBounds() ?? null
    return {
      shown: Boolean(win?.isVisible()),
      bounds,
      display: bounds ? describe(screen.getDisplayMatching(bounds)) : null,
      displays: screen.getAllDisplays().map(describe),
    }
  })
  const raf = await page.evaluate((ms) => new Promise((resolve) => {
    const gaps = []
    let last = null
    const started = performance.now()
    const tick = (now) => {
      if (last !== null) gaps.push(now - last)
      last = now
      if (now - started < ms) requestAnimationFrame(tick)
      else {
        gaps.sort((a, b) => a - b)
        const at = (q) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))]
        resolve({ frames: gaps.length, medianMs: Math.round(at(0.5) * 10) / 10, p90Ms: Math.round(at(0.9) * 10) / 10 })
      }
    }
    requestAnimationFrame(tick)
  }), sampleMs)
  return { ...placement, raf, qualified: raf.frames > 0 && raf.medianMs <= FRAME_MEDIAN_LIMIT_MS }
}

/** 一行人话:窗在哪块屏、几 Hz、rAF 中位 / p90、合不合格。 */
export function describeFrameEnvironment(env) {
  const where = env.display
    ? `${env.shown ? '窗在' : '窗未显示,按位置算是'}「${env.display.label || `屏 ${env.display.id}`}」${env.display.primary ? '(主屏)' : ''} ${env.display.hz}Hz`
      + `(窗 ${env.bounds.x},${env.bounds.y} ${env.bounds.width}×${env.bounds.height})`
    : '读不到窗'
  const verdict = env.qualified ? '合格' : `**不合格**(中位数 > ${FRAME_MEDIAN_LIMIT_MS}ms,毫秒格不判)`
  return `${where};rAF 帧间隔中位 ${env.raf.medianMs}ms / p90 ${env.raf.p90Ms}ms(闲时 ${env.raf.frames} 帧)—— 环境${verdict}`
}
