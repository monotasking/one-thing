/**
 * **这台壳连的是哪一种后端 —— 全壳只有这一个事实**(S4-b 笔 2;正本
 * `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.1)。
 *
 * 来源只有一处:Electron 壳里是 `host:connection` 成功那一支的 `backend` 一格(主进程按开关
 * `ONETHING_BACKEND_NEXT` 填,不加 IPC 通道);浏览器壳没有宿主,由 vite 的 define
 * `__ONETHING_BROWSER_BACKEND__` 交这一格(`vite.config.ts`)。落定它的只有
 * `platform/connection.ts`(连通那一刻,`settleBackendKind`)。
 *
 * ── 谁许读它 ──────────────────────────────────────────────────────────
 * 只有三处:`data/backends.ts`(数据层新旧两套实现的唯一选择点)、`main.tsx` 的启动表、
 * `platform/connection.ts`。别处要「新后端下怎样」,一律经 `backends.ts` 挑实现 —— 组件里
 * 没有 `if (next)`。一条单测扫源码钉住这三处(`platform/backend-kind.test.ts`,零基线)。
 *
 * ── 落定之前读 ───────────────────────────────────────────────────────
 * 落定之前答 `legacy`(老主进程不填这一格,缺席也读作 `legacy`)。所以凡是要挑实现的人都排在
 * 连通之后 —— `main.tsx` 把会话投影(它会造聊天机器)挪进了连通之后那一段,理由写在那里。
 */

export type BackendKind = 'legacy' | 'next'

/** vite 的 define(`vite.config.ts`);没有这条 define 的环境(node 脚本)里它不存在,所以先问 typeof。 */
declare const __ONETHING_BROWSER_BACKEND__: string | undefined

/** 浏览器壳(没有宿主)时的那一格。 */
export function browserShellBackendKind(): BackendKind {
  return typeof __ONETHING_BROWSER_BACKEND__ !== 'undefined' && __ONETHING_BROWSER_BACKEND__ === 'next'
    ? 'next'
    : 'legacy'
}

/**
 * 落定的那一格。它是**这个进程**的事实(一程只连一台后端),不是这个模块实例的:热更换掉
 * 这只模块时把它带过去(`import.meta.hot.data`),否则热更之后整壳会以为自己连的是旧后端。
 */
const carried = import.meta.hot?.data?.backendKind as BackendKind | undefined
let settled: BackendKind | undefined = carried

/** 这台壳连的是哪一种后端。落定之前答 `legacy`(见文件头)。 */
export function backendKind(): BackendKind {
  return settled ?? 'legacy'
}

/** 落定。只有 `platform/connection.ts` 调(以及测试)。 */
export function settleBackendKind(kind: BackendKind): void {
  settled = kind
}

if (import.meta.hot) {
  import.meta.hot.dispose((data: { backendKind?: BackendKind }) => {
    data.backendKind = settled
  })
}
