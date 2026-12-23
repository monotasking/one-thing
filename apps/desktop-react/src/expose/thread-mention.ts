export const THREAD_MENTION = /(?<![\w#.-])#?T(\d{1,4})(?!\w|[.-]\w)(?:\s?[「“(（]([^「」“”()（）\n]{1,80})[」”)）])?/

export interface ThreadMentionText {
  readonly ordinal: number
  readonly tail: string
}

export function threadMentionText(match: RegExpExecArray, title: string | null): ThreadMentionText {
  const [raw, ordinal, quoted] = match
  const head = /^#?T\d+/.exec(raw)?.[0].length ?? raw.length
  return { ordinal: Number(ordinal), tail: quoted !== undefined && quoted.trim() === title?.trim() ? '' : raw.slice(head) }
}
