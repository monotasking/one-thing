import type { ResourceReadView } from '@shared/ipc/resources'
import { onRunEnded } from './chat-source'
import type { ChangesBackend } from './changes-backend'
import type { GitDiffView, GitFileView, GitStatusView } from './changes-source'
import { gitPort, gitRef } from './git-port'
import { useExposeStore } from '../expose/store'

/**
 * **「改动」面的旧后端那一套**(S4-d 从 `changes-source.ts` 原样搬来;接缝在 `changes-backend.ts`)。冻结:只修 bug。
 *
 * 读法都打在后端 `git:` 资源上 —— 与模型调 `git` 那只工具是同一条路(音乐 / 浏览器立的那条判例在这里逐字适用:
 * 真源不在渲染进程里,壳与 AI 就不该各走各的路)。「旧了」只有一条路:**环境会话一轮跑完**(`onRunEnded`)。
 */

/* ── 结局 → 一句人话(四支,**不发明文案**)───────────────────────────────── */

/**
 * 与 `browser-source.readFailureText` 逐字相同的一句:把四支非 ok 折成 query 的
 * `error`,**每一支带的是后端自己的原话**。壳这边不替它写一句「读不到改动」——
 * 那会把「没权限」「这台机器没有 git」「git 退出码 128 加一段 stderr」三种完全
 * 不同的现场糊成同一句废话。
 */
function readFailureText(view: ResourceReadView): string {
  switch (view.kind) {
    case 'invalid':
      return view.message
    case 'denied':
      return view.reason
    case 'failed':
      return view.error.message
    default:
      return ''
  }
}

/**
 * **这一发是从哪条会话里发起的**。
 *
 * 答案只有一个产地:`expose.envSessionId`(环境会话,带粘性 —— 判词整段在
 * `content/session-projection.ts` 上)。它是后端判读根的钥匙(见 `GitPort.read`),
 * 而且与「哪一条会话跑完一轮才算数」问的是**同一格** —— 两处读同一个字段,
 * 不是巧合:改动面整件事的坐标系就是这条会话。
 *
 * 读不到(还没进过任何会话)= **不带**,让后端按它自己那条缺省落地。
 */
function originSessionId(): string | undefined {
  return useExposeStore.getState().envSessionId || undefined
}

async function readGit<T>(
  ref: string,
  name: string,
  query?: Record<string, unknown>,
): Promise<T> {
  const port = await gitPort()
  await port.ready()
  const answer = await port.read(ref, name, query, originSessionId())
  if (answer.kind === 'ok') return answer.value as T
  throw new Error(readFailureText(answer))
}

/** 一个文件的统一 diff(`diff` 那条读法;只有旧后端那一侧有,判词在 `changes-source.ts` 的 `diffQuery` 上)。 */
export function readLegacyGitDiff(root: string, path: string): Promise<GitDiffView> {
  return readGit<GitDiffView>(gitRef(root), 'diff', { path })
}

export const legacyChangesBackend: ChangesBackend = {
  status: (root) => readGit<GitStatusView>(gitRef(root), 'status'),
  file: (root, path) => readGit<GitFileView>(gitRef(root), 'file', { path }),
  /**
   * **环境会话一轮跑完 → 屏上的全都可能旧了**(旧后端没有「哪个仓变了」这句话)。
   *
   * ── 为什么只认**环境会话** ──────────────────────────────────────────────
   * 改动面画的是**某个工作目录**的事,而「此刻这台屏幕在哪个项目里」这句话的产地
   * 只有一个:`expose.envSessionId`(判词整段在 `content/session-projection.ts` 上
   * —— 它带粘性,焦点落到一片文件叶时不跟着换)。别的会话跑完一轮,多半改的是别的
   * 目录;为它重问一次,换来的是屏幕上这一份莫名其妙地闪一下读数。
   *
   * 两片会话叶并排时伴随面只跟环境会话 —— 既有裁定(正本 §8),这一句是同一条。
   */
  watch: (onStale) =>
    onRunEnded((sessionId) => {
      if (sessionId !== originSessionId()) return
      onStale(null)
    }),
}
