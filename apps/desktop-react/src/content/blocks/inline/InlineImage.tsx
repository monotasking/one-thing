import { useState } from 'react'
import { useT } from '../../../i18n'
import { Tooltip } from '../../../ui/Tooltip'
import { Image as ImageGlyph } from '../../../components/icons'
import type { InlineNode } from '../../model/inline'
import { displayAlt } from '../kinds/image/alt'
import { imageRefAddress, imageRefLabel } from '../asset/image-ref'
import { resolveAssetRef } from '../asset/resolve'
import { useMediaImage } from '../../../data/media-image'
import { useLocalImage } from '../../../data/local-image'
import { useObsidianEmbed } from '../../../data/obsidian-embed'
import { fileUrlOf } from '../../../data/viewer-kinds'
import { useReferenceHost } from '../../../references/host-context'
import s from './InlineRun.module.css'

/**
 * **行内图真的画成图**(2026-11-27 改,原判词在正本 §4)。
 *
 * 从前它是一颗芯片(`图形字 + 名字`):理由是行内塞一件「高度要等网络才知道」的
 * 物件会破掉 `pre-wrap` 的行律。用户真机上否了这条:README 的三枚徽章是同一段里
 * 的三行(`![Electron](…)` / `![Vue](…)` / …),画成芯片就等于「图片变成一个链接」。
 * 所以判据改成:**取得到字节就画 `<img>`,取不到才退回那颗芯片**。
 *
 * ── 取字节这条路与图块是同一条 ────────────────────────────────────────
 * 地址解析仍是 `asset/resolve.ts` 那一张表;相对路径的基准是**宿主递下来的 cwd**
 * (`ReferenceHost`:聊天是会话工作目录、查看器是文档目录 —— 与行内链接同一格);
 * 本机图的字节经后端读(`useLocalImage`),`![[x.png]]` 先按库配置解名字
 * (`useObsidianEmbed`)。这一层不新开任何一种取法。
 *
 * ── 什么时候还是芯片 ──────────────────────────────────────────────────
 * 解不开(相对路径没有基准 / 不认识的 scheme / 嵌入没找到 / 后端取不到字节且
 * `file://` 也失败)。芯片保留了原来那三件事:有名字、有地址提示、读屏说「图片 x」
 * —— 取不到的时候,这一格至少还说得清这里有什么。
 *
 * 非交互:点它没有任何事发生(点开放大仍是正本 §6 的 P4),所以不给 role、不接点击。
 * 地址走 `ui/Tooltip`(禁 native `title=`),Tooltip 是 cloneElement 注入,不多包 DOM。
 */
export function InlineImage({ node }: { node: Extract<InlineNode, { type: 'image' }> }) {
  const t = useT()
  const host = useReferenceHost()
  const baseDir = host.cwd
  const resolution = resolveAssetRef(node.ref, { baseDir })

  // hook 不许条件调用:不是那一路就传 undefined,它们什么都不读。
  const media = useMediaImage(resolution.status === 'media' ? resolution.fileName : undefined)
  const embed = useObsidianEmbed(
    resolution.status === 'embed' ? baseDir : undefined,
    resolution.status === 'embed' ? resolution.target : undefined,
  )
  const embedPath = embed.status === 'ready' ? embed.path : undefined
  const local = useLocalImage(embedPath ?? (resolution.status === 'ready' ? resolution.path : undefined))

  // 名字:alt ▷ 名字末段;引擎塞进 alt 的 `|mediaId:` 机器标记剥掉(与图块同一只)。
  const label = displayAlt(imageRefLabel(node.ref, node.alt))
  const hasSrc = embedPath !== undefined
    || resolution.status === 'ready'
    || (resolution.status === 'media' && media.status === 'ready')
  const baseSrc = !hasSrc
    ? undefined
    : embedPath
      ? fileUrlOf(embedPath)
      : resolution.status === 'ready'
        ? resolution.src
        : resolution.status === 'media'
          ? media.src
          : undefined
  // 本机图等字节:取的路上先画芯片(不是空白),取到再换成图。
  const src = local.status === 'ready' ? local.src : local.status === 'loading' ? undefined : baseSrc

  const [failedSrc, setFailedSrc] = useState<string>()
  if (src !== undefined && failedSrc !== src) {
    return (
      <Tooltip content={imageRefAddress(node.ref)}>
        <img
          className={s.inlineImage}
          data-testid="inline-image"
          src={src}
          alt={label}
          // 取不到(打包壳以外的 `file://`、远程 404…):退回芯片,而不是留一个破图标。
          onError={() => setFailedSrc(src)}
        />
      </Tooltip>
    )
  }

  return (
    <Tooltip content={imageRefAddress(node.ref)}>
      {/*
        * 读屏那一句由 aria-label 说全(「图片 x」)——芯片上的字只是名字,
        * 少了「图片」两个字念出来就是一个来历不明的词。
        */}
      <span className={s.image} aria-label={t('block.image.inline', { alt: label })}>
        <ImageGlyph className={s.imageGlyph} strokeWidth={1.75} aria-hidden="true" />
        {label}
      </span>
    </Tooltip>
  )
}
