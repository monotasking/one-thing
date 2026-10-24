#!/usr/bin/env node
/**
 * `gate:next-backend-version` —— 桌面借后端之前先对协议版本(10-24;契约 `packages/contract/backend.ts` 的
 * `BACKEND_PROTOCOL_VERSION`,桌面那一半在 `electron/backend-process.ts` 的 `refuse` 与 `electron/backend-next-profile.ts`)。
 *
 * 起因:用户 10-24 开着开关起桌面,桌面借到一台 10-21 起的旧新后端(那一版没有 CORS),窗口只报「连不上后端」。
 * 这道门造出那个现场再看桌面怎么做,两种形状各跑一遍:
 *  ① **旧形状**:在临时 store 上起一台真新后端,把它的发现文件改成加版本之前的样子(删掉 `protocolVersion`);
 *  ② **版本不同**:同样起一台,把 `protocolVersion` 改成一个比桌面期望大得多的数(比桌面新)。
 * 每一种都拉起桌面(屏外、临时 user-data-dir、`file` 档钥匙、假服务商),断言:
 *  · **不借**:渲染层的连接落定成失败(`window.__d0.rpcOk` 不是真),原因里点着那台的进程号;
 *  · **提示出现**:窗里亮出那条横幅,说清是哪一边旧、带着那台的进程号(中英两种界面语言都认);
 *  · **不另起后端**:发现文件一个字没动(没有第二台后端改写它),那台还活着,桌面的 `shell.jsonl` 里有
 *    「refused to adopt …」、没有「backend process spawned」。
 *
 * 纪律同 `scripts/lib/next-desktop-harness.mjs` 文件头:产物进门自己的构建目录、屏外档、临时目录、`finally` 收尸;
 * 那台「旧」后端是门自己起在临时 store 上的,不碰用户的任何后端。
 *
 * 跑法:`npm run gate:next-backend-version [-- --build-dir=<目录>] [-- --no-build]`。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  appRoot,
  createGateRun,
  delay,
  gateArgs,
  nextGateEnv,
  pidAlive,
  prepareArtifacts,
  waitFor,
} from './lib/next-desktop-harness.mjs'

const args = gateArgs()
const buildDir = path.resolve(args.get('build-dir') || path.join(appRoot, 'node_modules/.cache/gate-next-desktop'))

const results = []
function check(ok, label, detail = '') {
  results.push({ ok, label })
  process.stdout.write(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}\n`)
  if (!ok) throw new Error(`断言失败:${label}${detail ? ` —— ${detail}` : ''}`)
}

/** 横幅那句话里点着进程号的那半句(`src/i18n/{zh,en}.ts` 的 `backend.incompatibleOlder` / `Newer` 原文)。 */
const BANNER = {
  older: [/一台旧版本的后端正占着这个数据目录(进程 (\d+))/, /An older backend \(process (\d+)\)/],
  newer: [/一台比桌面新的后端正占着这个数据目录(进程 (\d+))/, /A newer backend \(process (\d+)\)/],
}

const SCENARIOS = [
  {
    label: '① 旧形状(发现文件里没有 protocolVersion,加版本之前的后端)',
    which: 'older',
    reshape: (facts) => {
      const shaped = { ...facts }
      delete shaped.protocolVersion
      return shaped
    },
  },
  {
    label: '② 版本不同(protocolVersion 比桌面期望的大,后端比桌面新)',
    which: 'newer',
    reshape: (facts) => ({ ...facts, protocolVersion: 999 }),
  },
]

async function scenario(run, artifacts, { label, which, reshape }) {
  process.stdout.write(`\n${label}\n`)
  const nextStore = await run.tempDir('next-version-gate-next-store-')
  const shellStore = await run.tempDir('next-version-gate-shell-store-')
  const userDataDir = await run.tempDir('next-version-gate-udd-')
  const env = nextGateEnv({ nextStore, shellStore, distDir: artifacts.distDir })

  const old = await run.startStandaloneBackend({ entry: artifacts.backendNextEntry, nextStore, env })
  const file = path.join(nextStore, 'run', 'http.json')
  const written = JSON.parse(readFileSync(file, 'utf8'))
  check(Number.isInteger(written.protocolVersion), `今天的新后端写发现文件时带着 protocolVersion(${written.protocolVersion})`)
  const shaped = JSON.stringify(reshape(written))
  writeFileSync(file, shaped, { mode: 0o600 })
  check(true, `把门自己起的那台(pid ${old.child.pid})的发现文件改成这一形:${shaped.replace(/"token":"[^"]*"/, '"token":"…"')}`)

  const { page } = await run.launchDesktop({ mainEntry: artifacts.mainEntry, env, userDataDir })
  const probe = await waitFor('渲染层的连接落定', async () => {
    const value = await page.evaluate(() => window.__d0 ?? null)
    return value && (value.rpcOk || value.error) ? value : undefined
  }, 40_000)
  check(probe.rpcOk !== true && String(probe.error ?? '').includes(`pid ${old.child.pid}`), `不借:连接落定成失败,原因里点着那台的进程号(${probe.error})`)

  const banner = await waitFor('横幅上屏(说清哪一边旧、带着进程号)', async () => {
    const text = await page.evaluate(() => document.body.innerText)
    for (const pattern of BANNER[which]) {
      const match = pattern.exec(text)
      if (match) return { line: match[0], pid: Number(match[1]) }
    }
    return undefined
  }, 20_000)
  check(banner.pid === old.child.pid, `提示出现:「${banner.line}」`)

  // 给「另起一台」留足时间:真要拉,监督件早就拉起来并改写发现文件了。
  await delay(2_000)
  check(readFileSync(file, 'utf8') === shaped, '不另起后端:发现文件一个字没动(没有第二台后端改写它)')
  check(pidAlive(old.child.pid), `那台还活着(pid ${old.child.pid}),桌面没去停它`)
  const shellLog = path.join(shellStore, 'log', 'shell.jsonl')
  const lines = await waitFor('桌面的 shell.jsonl 记下拒借那一行', () => {
    if (!existsSync(shellLog)) return undefined
    const text = readFileSync(shellLog, 'utf8')
    return text.includes('refused to adopt a backend that speaks another protocol') ? text : undefined
  }, 10_000)
  check(!lines.includes('backend process spawned'), 'shell.jsonl 里有「refused to adopt …」,没有「backend process spawned」(一台都没拉)')
  await run.closeAll()
}

async function main() {
  const run = createGateRun()
  try {
    process.stdout.write('\n门自己的产物(不碰 dist/ 与 dist-electron/)\n')
    const artifacts = prepareArtifacts({ buildDir, build: !args.has('no-build') })
    process.stdout.write(`  构建目录:${buildDir}\n`)
    for (const one of SCENARIOS) await scenario(run, artifacts, one)
  } finally {
    await run.closeAll()
  }
  process.stdout.write(`\n[gate:next-backend-version] ${results.length}/${results.length} 条通过\n`)
  process.stdout.write('[gate:next-backend-version] ok —— 旧形状与版本不同的那一台都不借、不另拉,横幅说清哪一边旧并带着进程号\n')
}

main().catch((error) => {
  process.stdout.write(`\n[gate:next-backend-version] FAILED:${error?.stack ?? error}\n`)
  process.exit(1)
})
