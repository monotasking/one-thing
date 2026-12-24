/**
 * **新后端的自述**(重写线 S4-a,`docs/design/rewrite-2026-10/schedule.md` §5;决策 U43 / U44)。
 *
 * 缺省(`ONETHING_BACKEND_NEXT` 不是 `0`)时 `main.ts` 把这一份递给 `BackendProcess`(`./backend-process.ts`),监督逻辑
 * (先借后拉、D11 限次重拉、停 / 留)一个字不改,不同的只有这张表里的几格:
 *
 *  · **进程入口** `dist-electron/backend-next.cjs`(`scripts/build-electron.mjs` 打的,运行时不要 tsx),同一只 Electron
 *    二进制 + `ELECTRON_RUN_AS_NODE=1` 起;入口之前带 `--use-env-proxy`(Electron 41 内嵌的 Node 24.14 认它,与 CLI 拉起
 *    时同一个旗子:出网按 `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` 走代理,U43),入口之后 `--store <store>`。
 *  · **store** 是新后端自己那一份:`ONETHING_NEXT_STORE_PATH`,缺省 `~/.onething-next`(与新 CLI 同一份;旧 store 不迁移,U3)。
 *  · **发现文件只认事实**(U44 ②):同一个位置 `<store>/run/http.json`,读地址、token、pid、开始时间,不看任何 owner /
 *    launcher 分类。「是不是我拉起的」只记在 `BackendProcess` 的内存里:这一程拉起的才停,进来时已经活着的(新 CLI
 *    `backend start` 起的、上次留下的)一律只借、从不停、不许「重启」—— 要停用 `onething-next backend stop`。
 *  · **重拉不承诺端口与 token 不变**(U44 ④):新后端每次自己铸 token、拿动态端口;重拉后的新地址放进后端状态
 *    (`BackendProcessSnapshot.connection` → `host:backend-state`)推给界面,界面重连是 S4-b 的事。
 *  · **父进程管道**(U44 ③):拉起时在 `PARENT_LIFELINE_FD` 上多接一根管道并带 `--exit-with-parent`;桌面怎么死
 *    (Quit、崩溃、被 `kill -9`)操作系统都会关掉这一头,后端读到关闭就走与 SIGTERM 同一条收尾路 —— 零轮询、不受
 *    进程号复用影响。「退出后继续运行」开着就不接(`BackendProcess` 在拉起那一刻问)。
 *  · **借之前先对协议版本**(10-24):发现文件里的 `protocolVersion` 与这台桌面说的 `EXPECTED_BACKEND_PROTOCOL_VERSION`
 *    对不上(含没有这一格 = 加它之前的旧后端)就不借、也不另拉,界面说清先停掉哪一台(`BackendProcess` 的 `refuse`)。
 *    期望的版本是桌面自己抄的一个常量 —— 两个世界不互相 import,与契约对不对得上由单测钉着。
 *  · **stdout / stderr 与日志是同一份文件** `<store>/log/backend.log`(新后端的日志就是写在 stderr 上的 JSON 行),
 *    接着往后写 —— 与新 CLI 拉起时落的是同一个文件,「定位后端日志」指的也是它。
 *
 * 零 electron import、零新世界 import(`old-import:gate`:旧世界不引 `@onething/backend-next` / `@onething/contract`)。
 */
import { readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BackendIncompatibility, BackendProfile, BackendRecord } from './backend-process.js'
import { discoveryPath } from './discovery.js'

/** 开关的环境变量名。缺省是新后端,只有 `0` 选旧后端(12-18 起)。 */
export const BACKEND_NEXT_SWITCH = 'ONETHING_BACKEND_NEXT'

/** 新后端出网走代理的那个运行时旗子(U43)。 */
export const ENV_PROXY_FLAG = '--use-env-proxy'

/** 新后端「父进程管道一关就收尾」的旗子(它在 `PARENT_LIFELINE_FD` 上开那根管道)。 */
export const EXIT_WITH_PARENT_FLAG = '--exit-with-parent'

/**
 * 这台桌面说的新后端线上协议版本。与 `packages/contract/backend.ts` 的 `BACKEND_PROTOCOL_VERSION` 是**同一个数**:
 * 旧世界不许 import 契约(`old-import:gate`),所以抄一份;两边对不对得上由 `__tests__/backend-next-profile.test.ts`
 * 读契约源码比对(与 `PARENT_LIFELINE_FD` 两边各写一份、由门跑出来同一个办法)。契约那边加一时这里跟着加一 ——
 * 那一笔本来就要改桌面说的话。
 */
export const EXPECTED_BACKEND_PROTOCOL_VERSION = 1

/** 借之前那一问:发现文件里的协议版本与桌面期望的对得上就是 undefined;对不上(含没有这一格)答两边的版本。 */
export function protocolMismatchOf(record: BackendRecord): BackendIncompatibility | undefined {
  if (record.protocolVersion === EXPECTED_BACKEND_PROTOCOL_VERSION) return undefined
  return { found: record.protocolVersion ?? null, expected: EXPECTED_BACKEND_PROTOCOL_VERSION }
}

export function backendNextSelected(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[BACKEND_NEXT_SWITCH] !== '0'
}

/** 新后端的 store 根:与新后端进程入口、新 CLI 同一条读法(`ONETHING_NEXT_STORE_PATH`,缺省 `~/.onething-next`)。 */
export function resolveNextStoreRoot(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.ONETHING_NEXT_STORE_PATH || path.join(os.homedir(), '.onething-next'))
}

export function nextBackendLogPath(storeRoot: string): string {
  return path.join(storeRoot, 'log', 'backend.log')
}

/** 读新后端的发现文件,只取事实。不存在 / 坏了 / 缺事实 → undefined(永不抛)。 */
export function readNextDiscovery(storeRoot: string): BackendRecord | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(discoveryPath(storeRoot), 'utf-8'))
    if (!parsed || typeof parsed !== 'object') return undefined
    const record = parsed as Partial<Record<keyof BackendRecord, unknown>>
    if (typeof record.port !== 'number' || !Number.isFinite(record.port) || record.port <= 0) return undefined
    if (typeof record.host !== 'string' || !record.host) return undefined
    if (typeof record.pid !== 'number' || !Number.isFinite(record.pid)) return undefined
    return {
      port: record.port,
      host: record.host,
      ...(typeof record.token === 'string' && record.token ? { token: record.token } : {}),
      pid: record.pid,
      startedAt: typeof record.startedAt === 'number' ? record.startedAt : 0,
      ...(typeof record.protocolVersion === 'number' && Number.isInteger(record.protocolVersion) ? { protocolVersion: record.protocolVersion } : {}),
    }
  } catch {
    return undefined
  }
}

/** 删掉**这个 pid** 写的那份发现文件;已经被新实例重写(pid 对不上)就不动。答删没删,永不抛。 */
export function removeNextDiscoveryOf(storeRoot: string, pid: number): boolean {
  const record = readNextDiscovery(storeRoot)
  if (!record || record.pid !== pid) return false
  try {
    rmSync(discoveryPath(storeRoot), { force: true })
    return true
  } catch {
    return false
  }
}

export const NEXT_BACKEND_PROFILE: BackendProfile = {
  entryName: 'backend-next.cjs',
  readDiscovery: readNextDiscovery,
  removeDiscoveryOf: removeNextDiscoveryOf,
  stdioPath: nextBackendLogPath,
  stdioFlags: 'a',
  logPath: nextBackendLogPath,
  keepsAddress: false,
  ownsAdopted: () => false,
  parentLifeline: true,
  incompatibility: protocolMismatchOf,
  launch: ({ entry, storeRoot, env, exitWithParent }) => ({
    args: [ENV_PROXY_FLAG, entry, '--store', storeRoot, '--launched-by', 'desktop', ...(exitWithParent ? [EXIT_WITH_PARENT_FLAG] : [])],
    env: { ...env, ELECTRON_RUN_AS_NODE: '1', ONETHING_NEXT_STORE_PATH: storeRoot },
  }),
}
