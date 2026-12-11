import type { BlockModel } from '../../../model/blocks'
import { registerBlock } from '../../registry'
import { resolveAssetRef } from '../../asset/resolve'
import { knownSize } from '../../asset/dimensions'
import { peekMediaImage } from '../../../../data/media-image'
import { peekLocalImage } from '../../../../data/local-image'
import { peekObsidianEmbed } from '../../../../data/obsidian-embed'
import { fileUrlOf } from '../../../../data/viewer-kinds'
import { imageRefAddress, imageRefAlt, imageRefName } from '../../asset/image-ref'
import { displayAlt } from './alt'
import { BlockImage } from './Image'

type ImageModel = Extract<BlockModel, { kind: 'image' }>

registerBlock({
  kind: 'image',
  presentation: 'object',
  stream: { midway: 'hold', settled: 'swap', failure: 'honest', identity: 'origin', geometry: 'reserve' },
  Component: BlockImage,
  chrome: (model) => ({ id: 'image', meta: imageMeta(model) }),
  frontActions: 1,
  actions: (model, ctx) => [
    {
      verb: 'zoom',
      image: () => {
        const resolution = resolveAssetRef(model.ref, { baseDir: ctx.baseDir })
        if (resolution.status === 'media') {
          const src = peekMediaImage(resolution.fileName)
          if (!src || !knownSize(imageRefAddress(model.ref))) return undefined
          return { src, alt: displayAlt(model.alt) }
        }
        if (resolution.status === 'embed') {
          const path = peekObsidianEmbed(ctx.baseDir, resolution.target)
          if (!path) return undefined
          const src = fileUrlOf(path)
          if (!knownSize(src)) return undefined
          return { src: peekLocalImage(path) ?? src, alt: displayAlt(imageRefAlt(model.ref, model.alt)) }
        }
        if (resolution.status !== 'ready') return undefined
        if (!knownSize(resolution.src)) return undefined
        const src = resolution.path ? peekLocalImage(resolution.path) ?? resolution.src : resolution.src
        return { src, alt: displayAlt(model.alt) }
      },
    },
    { verb: 'view-source' },
  ],
}, import.meta.hot)

function imageMeta(model: ImageModel): string | undefined {
  if (model.ref.kind === 'embed') return imageRefName(model.ref) || undefined
  const url = model.ref.url
  const resolution = resolveAssetRef(model.ref, {})
  if (resolution.status === 'media') return resolution.fileName
  if (/^https?:/i.test(url)) {
    try {
      return new URL(url).host || undefined
    } catch {
      return undefined
    }
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) && !/^file:/i.test(url)) return undefined
  const name = url.split(/[?#]/)[0]?.split('/').filter(Boolean).pop()
  return name || undefined
}
