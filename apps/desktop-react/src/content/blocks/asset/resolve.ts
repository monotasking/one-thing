import type { ImageRef } from '../../model/blocks'
import { fileUrlOf } from '../../../data/viewer-kinds'
import { isHostAllowed } from './remote-policy'
/* 相对地址拼目录的那一句只有一份(`joinPosix`:posix join + 归一 `..`),
 * 住在引用层那只纯判据文件里 —— 11-25 引用层解相对路径时也读它。 */
import { joinPosix } from '../../../references/kinds/path-ref'

/**
 * 地址解析 —— **资产层的第二张表**(正本 §2)。
 *
 * ── 为什么它不住 `kinds/image/` 里 ────────────────────────────────────
 * 「一个地址怎么变成能喂给 `<img src>` 的东西」不是图片的私事:视频、文件、将来
 * 任何资产块都要答同一个问题,而远程放行与 scheme 白名单更是**一台机器一份政策**,
 * 不该有第二处判据。所以它住 `blocks/asset/`,图片块只是它今天唯一的消费者。
 * 加一个 `video` 块时这个文件一个字不改 —— 那是骨架抽到位的判据(正本 §5)。
 *
 * ── 同步、纯 ──────────────────────────────────────────────────────────
 * 今天的 `ImageRef` 只有 `url` 一员,答案当场算得出来。要读字节的那一档(`media:`,
 * G 线 §23)也只在这里**认出名字**,取字节交给消费者(`data/media-image.ts`)——
 * 这个函数因此仍然同步、纯。
 */
export type AssetResolution =
  /**
   * 能直接喂给 `<img src>` 的那个字符串。
   *
   * `path` 是**由本机路径算出来的那两支**(绝对路径 `/…`、相对路径 + `baseDir`)才有的
   * 一格:本机绝对路径。`src` 的 `file://` 只在 file:// 起源的页面(打包壳)里取得到,
   * dev 服务器与浏览器面上浏览器不许 http 页面读本地文件 —— 于是消费者拿 `path` 经
   * 后端读字节(`data/local-image.ts` → `workspace.readImage`),`src` 退成「后端没有
   * 这一格时的老路」。`data:` / `file:` / 远程那几支没有它(它们的字节不由本机路径来)。
   */
  | { status: 'ready'; src: string; path?: string }
  /** 远程且这台还没放行这个宿主 —— 等人点一下(见 remote-policy.ts 的判词)。 */
  | { status: 'gated'; host: string }
  /**
   * 媒体库里的一个文件(`media://<name>`,生图流写进账本的就是这一种,G 线 §23)。
   * 这一档**不给 src**:字节要经通用 RPC 取(`data/media-image.ts`),`<img>` 直接打
   * core 带不了 Bearer。解析本身仍同步、纯 —— 这里只认出「是媒体库的哪个名字」,
   * 一字不读网络;取字节是消费者的事。它是资产层的一档,与图片无关:将来 `video`
   * 块的 `media://` 走的是同一支。
   */
  | { status: 'media'; fileName: string }
  /**
   * Obsidian 的嵌入(`![[x.png]]`,2026-11-26):作者写的是一条**名字**,不是一条地址。
   * 这一档**不给 src**:按名找哪个文件要读库自己的配置(`.obsidian/app.json` 的
   * `attachmentFolderPath`)再逐个 stat,是一次异步 —— 那一步住
   * `data/obsidian-embed.ts`,与 `media:` 那一档「这里只认出名字、取件归消费者」
   * 同一条分界。解析本身仍同步、纯。
   */
  | { status: 'embed'; target: string }
  /**
   * 解不出来。`reason` 是**机器口径的一个词**,不是界面文案(与块的 `reason` 同一条
   * 判据:换一门语言它不该跟着变),界面上说哪句话由组件查字典。
   */
  | { status: 'unresolvable'; reason: 'no-base' | 'scheme' }

/** 解析现场。`baseDir` 可缺席 = **这里没有文档位置**(没有工作目录的聊天、独立渲染一段 markdown)。 */
export interface AssetResolveCtx {
  baseDir?: string
}

/** 认得的 scheme —— 白名单,不是黑名单(§六 11:`javascript:` 这类一律挡在外面)。 */
const KNOWN_SCHEMES = new Set(['data:', 'http:', 'https:', 'file:', 'media:'])

/** `scheme:` 的形状(RFC 3986)。`./a:b.png` 命不中它 —— 冒号前面得是一串合法的 scheme 字。 */
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/

export function resolveAssetRef(ref: ImageRef, ctx: AssetResolveCtx): AssetResolution {
  // 嵌入与地址是两种东西:它没有 scheme、也不相对谁拼 —— 它按**名字**在库里找。
  if (ref.kind === 'embed') return { status: 'embed', target: ref.target }
  const url = ref.url
  const scheme = SCHEME.exec(url)?.[0]?.toLowerCase()

  if (scheme) {
    if (!KNOWN_SCHEMES.has(scheme)) return { status: 'unresolvable', reason: 'scheme' }
    if (scheme === 'http:' || scheme === 'https:') return resolveRemote(url)
    if (scheme === 'media:') return resolveMedia(url)
    // data: 与 file: 原样 —— 前者字节就在地址里,后者已经是一条本机 URL。
    // file: 只在 file:// 起源的页面(打包壳)取得到,dev / 浏览器面上会落 onError
    // 的诚实态 —— 那是宿主的事实,与查看器 image 型同一条限制。它没有 `path`:
    // 作者写的是一条 URL,不是一条由本机路径算出来的地址,这里不反解它。
    return { status: 'ready', src: url }
  }

  // `/uploads/x.png` 这种网站式绝对路径在这台上按本机路径解(真店里有 13 处)。
  // 它多半取不到 —— 那是对的:取不到就落诚实态显出地址,而不是画一个破图标
  // 或者悄悄编一个宿主出来拼成 http 地址。
  // 同样先解百分号(CommonMark 里空格写成 `%20`,文件系统里它就是一个空格)——
  // 与相对路径那一支同一条纪律,`fileUrlOf` 随后逐段重新编码。
  if (url.startsWith('/')) return localReady(decodePath(url))

  // 相对路径是真店里的大头(183/247):Obsidian 笔记里的 `../../91 Attachments/x.png`,
  // 经 read 工具或查看器进来。解得开的前提是知道「相对谁」。
  if (!ctx.baseDir) return { status: 'unresolvable', reason: 'no-base' }
  return localReady(joinPosix(ctx.baseDir, decodePath(url)))
}

/**
 * 一条本机绝对路径 → 两种说法。`src` 是浏览器自己能取的那一条(`file://`,打包壳里成立),
 * `path` 是后端能读的那一条(`data/local-image.ts`,dev / 浏览器面上靠它)。
 *
 * 两者都给,选哪一条由消费者按「后端有没有读图那一格」判 —— 判据不在这一层,这一层只
 * 交事实(与 `media:` 那一档「只认出名字、取字节归消费者」同一条分界)。
 */
function localReady(path: string): AssetResolution {
  return { status: 'ready', src: fileUrlOf(path), path }
}

function resolveRemote(url: string): AssetResolution {
  const host = hostOf(url)
  if (!host) return { status: 'unresolvable', reason: 'scheme' }
  return isHostAllowed(host) ? { status: 'ready', src: url } : { status: 'gated', host }
}

/**
 * `media://<name>` → 媒体库里的那个文件名。名字按百分号解一次(markdown 地址是编码过的,
 * 后端按原名对资产表)。解出来是空的、或里面还带路径段 —— 那不是媒体库那一种地址
 * (媒体库的名字是 `<id><ext>`,没有目录),当「不认识的地址」落诚实态;后端同样会拒,
 * 这里先拦下是为了不白发一次请求,不是第二份判据。
 */
function resolveMedia(url: string): AssetResolution {
  const name = decodePath(url.slice('media:'.length).replace(/^\/\//, '').split(/[?#]/)[0] ?? '')
  if (!name || name.includes('/') || name.includes('\\')) return { status: 'unresolvable', reason: 'scheme' }
  return { status: 'media', fileName: name }
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host || undefined
  } catch {
    // `http://` 后面什么都没有之类 —— 说不出宿主就没法按宿主放行,当解不开处理。
    return undefined
  }
}

/**
 * markdown 里的地址是**百分号编码过的**(CommonMark 要求空格写成 `%20`),而文件
 * 系统里那个文件叫「91 Attachments」。解码失败(半截的 `%` 序列)就原样用 ——
 * 抛出去会把一整块内容炸掉,而一个解不开的名字最坏的后果只是这张图取不到。
 */
function decodePath(rel: string): string {
  try {
    return decodeURIComponent(rel)
  } catch {
    return rel
  }
}
