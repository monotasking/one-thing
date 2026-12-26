const APPS_ONLY = ['search', 'todo', 'music', 'memory', 'terminal', 'browser']
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(page, read, arg, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await page.evaluate(read, arg)) return true
    await pause(50)
  }
  return false
}

const sidebarShown = () => {
  const el = document.querySelector('[data-shelf="left"]')
  return Boolean(el && !el.hasAttribute('data-shelf-collapsed') && el.getBoundingClientRect().width > 100)
}

const pressToggle = (host) => document.querySelector(`${host} [data-shelf-toggle="left"]`)?.click()

export async function openSidebar(page) {
  if (!(await page.evaluate(sidebarShown))) await page.evaluate(pressToggle, '[data-testid="topbar"]')
  if (!(await until(page, sidebarShown))) throw new Error('左架子没有摊开')
  await page.evaluate(() => document.querySelector('[data-shelf="left"] [data-tab-id="panel:sessions"][aria-selected="false"]')?.click())
}

export async function closeSidebar(page) {
  if (!(await page.evaluate(sidebarShown))) return
  await page.evaluate(pressToggle, '[data-shelf="left"]')
  const gone = () => (document.querySelector('[data-shelf="left"]')?.getBoundingClientRect().width ?? 0) < 1
  if (!(await until(page, gone))) throw new Error('左架子没有收起')
}

const press = (testId) => {
  const el = document.querySelector(`[data-testid="${testId}"]`)
  if (!el) return false
  el.click()
  return true
}

const shown = (testId) => Boolean(document.querySelector(`[data-testid="${testId}"]`))

export async function openApps(page) {
  await openSidebar(page)
  if (!(await page.evaluate(shown, 'entry-apps')) && !(await until(page, press, 'entry-workspace'))) throw new Error('左架子底部没有工作区那一行')
  if (!(await until(page, press, 'entry-apps'))) throw new Error('工作区菜单里没有「所有应用」')
}

export async function pressEntry(page, id) {
  if (id === 'apps') return openApps(page)
  if (!APPS_ONLY.includes(id)) {
    await openSidebar(page)
    if (!(await until(page, press, `entry-${id}`))) throw new Error(`没有入口 ${id}`)
    return
  }
  await openApps(page)
  if (!(await until(page, press, `apps-row-${id}`))) throw new Error(`「所有应用」里没有 ${id}`)
}

export async function placeEntry(page, id, key) {
  await openSidebar(page)
  const inApps = APPS_ONLY.includes(id)
  const openMenu = (testId) => {
    const el = document.querySelector(`[data-testid="${testId}"]`)
    if (!el) return false
    const r = el.getBoundingClientRect()
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.top + 8 }))
    return true
  }
  if (inApps) await openApps(page)
  if (!(await until(page, openMenu, inApps ? `apps-row-${id}` : `entry-${id}`))) throw new Error(`没有入口 ${id}`)
  if (!(await until(page, press, `place-${key}`))) throw new Error(`${id} 的菜单里没有 place-${key}`)
  await pause(500)
  return true
}

export async function hidePanel(page, testId) {
  const press = (id) => {
    let host = document.querySelector(`[data-testid="${id}"]`)?.parentElement ?? null
    const leftToggle = host?.closest('[data-shelf="left"]')?.querySelector('[data-shelf-toggle="left"]')
    if (leftToggle) {
      leftToggle.click()
      return true
    }
    while (host && !host.querySelector('[data-testid="panel-hide"]')) host = host.parentElement
    const hide = host?.querySelector('[data-testid="panel-hide"]')
    if (!hide) return false
    hide.click()
    return true
  }
  if (!(await until(page, press, testId))) throw new Error(`${testId} 的檐上没有收起钮`)
}
