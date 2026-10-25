import type { GitFileView, GitStatusView } from './changes-source'

/**
 * **「改动」面的数据层接缝**(S4-d;正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2,`git.md`)。
 *
 * 改动面要后端答的只有三件事:一个工作目录此刻改了什么、一个文件的两版原文、什么时候这两样旧了。两套实现:
 *  · 旧后端 `changes-backend-legacy.ts`:`git:` 资源的 `status` / `file` 两条读法,「环境会话一轮跑完」算旧了;
 *  · 新后端 `next/changes-next.ts`:契约 `git` 的 `status` / `original` 加 `workspace.read`(盘上那一版),
 *    信号 `git.changed` 说哪个仓旧了,断线重连算全旧了。
 * 挑哪一套只在 `changes-source.ts` 经 `chooseBackend` 判;读数的缓存、在场账、刷新的分流都留在那只文件里,两套共用。
 *
 * `diff` 那条读法(统一 diff 原文)**不在这里**:壳里零消费者,只有旧后端那一侧有,判词在 `changes-source.ts` 的 `diffQuery` 上。
 */
export interface ChangesBackend {
  /** 一个工作目录此刻改了什么。「不是 git 仓库」答 `{ repo: false }`(一种状态,不是失败)。 */
  status(root: string): Promise<GitStatusView>
  /** 一个文件的两版原文(上一次提交里那一版 / 盘上那一版);`path` 相对仓库根。 */
  file(root: string, path: string): Promise<GitFileView>
  /**
   * 订「改动旧了」:第一份改动面到场时订,最后一份离场时退(交回退订)。`repoRoot` 是旧了的那个仓的根;
   * `null` = 屏上的全都可能旧了。
   */
  watch(onStale: (repoRoot: string | null) => void): () => void
}
