import { base64Head, imageFactsOf } from '@onething/contract/image-size'
import type { ToolMedia } from '@onething/contract/session-records'
import type { ModelMedia } from '@onething/contract/stages'
import { imageTokensOf } from '@onething/contract/token-count'

const REQUEST_IMAGES_LIMIT = 100
const REQUEST_IMAGES_LIMIT_WITH_LARGE = 20
const LARGE_IMAGE_SIDE = 3_000
const IMAGE_HEAD_SCAN_BYTES = 64 * 1024
const ANSWERED_DROPPED_TOGETHER = 5
const TOOL_IMAGES_WINDOW_SHARE = 0.5
export const TOOL_IMAGES_LIMIT_MB = 20

export interface ToolImagesOffer {
  readonly answered: readonly ToolMedia[]
  readonly unanswered: readonly ToolMedia[]
  readonly attached: readonly ModelMedia[]
  readonly maxImages: number
  readonly contextWindow: number
  load(media: ToolMedia): Promise<ModelMedia>
}

export interface ToolImagesSent {
  readonly shown: ReadonlyMap<ToolMedia, ModelMedia>
  readonly limit: number
}

interface MeasuredImage {
  readonly media: ToolMedia
  readonly image: ModelMedia
  readonly tokens: number
  readonly large: boolean
}

export async function toolImagesWithinLimits(offer: ToolImagesOffer): Promise<ToolImagesSent> {
  const { attached, contextWindow } = offer
  const most = Math.min(REQUEST_IMAGES_LIMIT, offer.maxImages)
  const attachedLarge = attached.some(({ data }) => isLarge(data))
  const limitOf = (kept: readonly MeasuredImage[]): number => (attachedLarge || kept.some(({ large }) => large) ? Math.min(REQUEST_IMAGES_LIMIT_WITH_LARGE, most) : most)

  const given = [...offer.answered, ...offer.unanswered]
  const start = firstFitting(given, offer.answered.length, (kept) => attached.length + kept.length <= most && sum(kept, ({ ref }) => ref.bytes) <= TOOL_IMAGES_LIMIT_MB * 1024 * 1024)

  const measured = await Promise.all(given.slice(start).map(async (media) => measure(media, await offer.load(media))))
  let limit = most
  const from = firstFitting(measured, Math.max(0, offer.answered.length - start), (kept) => {
    const allowed = limitOf(kept)
    const fits = attached.length + kept.length <= allowed && sum(kept, ({ tokens }) => tokens) <= contextWindow * TOOL_IMAGES_WINDOW_SHARE
    if (!fits) limit = allowed
    return fits
  })
  return { shown: new Map(measured.slice(from).map(({ media, image }) => [media, image])), limit }
}

function firstFitting<T>(items: readonly T[], answered: number, fits: (kept: readonly T[]) => boolean): number {
  let from = 0
  while (from < items.length && !fits(items.slice(from))) from += from < answered ? Math.min(ANSWERED_DROPPED_TOGETHER, answered - from) : 1
  return from
}

function measure(media: ToolMedia, image: ModelMedia): MeasuredImage {
  return { media, image, tokens: imageTokensOf(image.data), large: isLarge(image.data) }
}

function isLarge(data: string): boolean {
  const facts = imageFactsOf(base64Head(data, IMAGE_HEAD_SCAN_BYTES))
  return facts === null || facts.width <= 0 || facts.height <= 0 || Math.max(facts.width, facts.height) > LARGE_IMAGE_SIDE
}

function sum<T>(items: readonly T[], of: (item: T) => number): number {
  return items.reduce((total, item) => total + of(item), 0)
}
