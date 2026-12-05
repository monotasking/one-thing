import type { FilesBackend } from './files-backend'

/**
 * **旧后端那一口「把一张本机图读成 data URL」**(2026-11-27)。
 *
 * ── 为什么是 markdown 域 ────────────────────────────────────────────────
 * 旧后端的 `files` 域只读文本(`readContent` 回 `content: string`),没有读图那一格 ——
 * 所以 `FilesBackend.pictureSource` 在旧后端上从来是缺席的,查看器与 markdown 图都
 * 落到 `file://`。而 `file://` 只在 file:// 起源的页面(打包壳)里取得到:dev 服务器
 * 与浏览器壳是 http 起源,Chromium 不许它们读本地文件 —— 屏幕上就是「取不到」。
 *
 * markdown 域早就有 `markdown.resolveAsset`:编辑器拿它把 `![[图]]` 读成 data URL,
 * 它读的是**任意本机图片**(桌面这一档没有沙箱夹紧)。这里只借它读字节,不发新 RPC、
 * 不加新契约 —— 能力接在 `FilesBackend.pictureSource` 这一格上,于是查看器的图片型、
 * markdown 图块、将来任何资产块读的是同一口。
 *
 * ── 失败一律 null ──────────────────────────────────────────────────────
 * 没连上 / 连的是新后端(`onethingClient` 会拒)/ 后端说读不了 / 不是图片:一律答
 * `null`,调用方退回 `file://`(打包壳里那就是能用的那一条)。这一层不造第二种失败形状。
 */
export const readPictureViaMarkdownRpc: NonNullable<FilesBackend['pictureSource']> = async (path: string) => {
  try {
    const [{ onethingClient }, { markdownRouter }] = await Promise.all([
      import('../platform/connection'),
      import('@shared/ipc/markdown'),
    ])
    const client = await onethingClient()
    const answer = await client.api(markdownRouter).resolveAsset({ documentPath: path, rawTarget: path })
    return answer.success ? answer.asset?.dataUrl ?? null : null
  } catch {
    return null
  }
}
