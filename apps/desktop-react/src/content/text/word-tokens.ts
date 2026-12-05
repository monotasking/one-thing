/**
 * **一段正文 → 一串词**(ChatGPT 桌面端 `StreamingMarkdown` 的第三步,逆向记录在
 * `chatgpt-ui-teardown.html` §2.1)。
 *
 * ── 为什么是词不是字 ──────────────────────────────────────────────────
 * 淡入的单位决定读感:一个字一个字亮出来像逐字打印,一个词一个词亮才像「写」。
 * 所以 ASCII 按连续的字母数字切,**标点与空格并到前一个词**(`world, ` 是一格);
 * 有非 ASCII 字符时交给 `Intl.Segmenter` 的 word 粒度 —— 中文因此按词而不是按字
 * 淡入(它认 `你好` / `世界`,不认 你 / 好 / 世 / 界)。两路都把「非词片段」并到
 * 前一个词,规则与逆向记录里的 demo 逐字同源。
 *
 * ── 为什么每格带 `start` ──────────────────────────────────────────────
 * 那一格是 React 的 key。流式文本只会在末尾增长,所以一个词的起点一旦定下就再也
 * 不变 —— 已经显示的 span 不会因为「后面又多了一句」而换身份、重播淡入。这比
 * 「和上一帧逐个比对再分配 key」便宜,而且不依赖上一帧还在。
 *
 * ── LRU ───────────────────────────────────────────────────────────────
 * 同一份文本在 React 重渲染时会再问一次(父组件因为别的原因重渲染),而
 * `Intl.Segmenter` 是这一路的常数项开销。按文本缓存最近 500 份:命中即提到队尾,
 * 满了从最旧那头丢。文本本身每帧都在变,所以它是**重渲染缓存**,不是跨流缓存。
 */

export interface WordToken {
  /** 在源文本里的起点(UTF-16 下标)= React key。 */
  readonly start: number
  /** 这一格连同它后面的标点 / 空格。所有格的文本依次相接等于源文本。 */
  readonly text: string
}

const CACHE_CAPACITY = 500
const cache = new Map<string, readonly WordToken[]>()

/** 一段正文切成词。返回的数组在缓存命中时是**同一个实例**(渲染层可以按引用短路)。 */
export function tokenizeWords(text: string): readonly WordToken[] {
  const hit = cache.get(text)
  if (hit) {
    // 命中即提到队尾:LRU 的「最近用过」只有这一种写法。
    cache.delete(text)
    cache.set(text, hit)
    return hit
  }
  const tokens = split(text)
  cache.set(text, tokens)
  if (cache.size > CACHE_CAPACITY) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  return tokens
}

/** 测试口:清掉缓存(不含任何产品状态,用例之间互不污染)。 */
export function __resetWordTokenCacheForTests(): void {
  cache.clear()
}

function split(text: string): readonly WordToken[] {
  if (text === '') return []
  // 纯 ASCII 走快路:不碰 Segmenter,也不建迭代器。
  if (isAllAscii(text)) return splitAscii(text)
  return splitSegmenter(text)
}

/** ASCII:字母数字串是一格,标点 / 空格并到前一格;开头的标点自成第一格。 */
function splitAscii(text: string): readonly WordToken[] {
  const tokens: WordToken[] = []
  let i = 0
  while (i < text.length) {
    const wordStart = i
    const alnum = isAsciiAlnum(text.charCodeAt(i))
    while (i < text.length && isAsciiAlnum(text.charCodeAt(i)) === alnum) i += 1
    if (tokens.length > 0 && !alnum) {
      // 非词片段并到前一个词(`hello, ` 是一格)。
      const prev = tokens[tokens.length - 1]!
      tokens[tokens.length - 1] = { start: prev.start, text: prev.text + text.slice(wordStart, i) }
    } else {
      tokens.push({ start: wordStart, text: text.slice(wordStart, i) })
    }
  }
  return tokens
}

function isAllAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x7f) return false
  }
  return true
}

function isAsciiAlnum(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

/**
 * 非 ASCII:`Intl.Segmenter` 的 word 粒度。非词片段并到前一格;开头的非词片段
 * 自成第一格(与 demo 的 `parts.push("")` 那一支同义 —— 它保证逐字拼回去等于原文)。
 */
function splitSegmenter(text: string): readonly WordToken[] {
  const Segmenter = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter
  if (Segmenter === undefined) return splitFallback(text)
  const segmenter = new Segmenter(undefined, { granularity: 'word' })
  const tokens: WordToken[] = []
  for (const segment of segmenter.segment(text)) {
    const wordLike = segment.isWordLike && !/^\s*$/.test(segment.segment)
    if (!wordLike) {
      if (tokens.length === 0) tokens.push({ start: segment.index, text: segment.segment })
      else {
        const prev = tokens[tokens.length - 1]!
        tokens[tokens.length - 1] = { start: prev.start, text: prev.text + segment.segment }
      }
      continue
    }
    tokens.push({ start: segment.index, text: segment.segment })
  }
  return tokens
}

/*
 * 模块级可变状态(那张 LRU)配一段 HMR 退役 —— 与 `markdown/incremental.ts` 的
 * 两台机器同一条纪律:热更换掉的是分词器,旧缓存还留着就是「新代码 + 旧产物」,
 * 而这份产物的形状(起点 / 切法)可能已经变了。生产构建里 `import.meta.hot` 恒为
 * undefined,整段被摇掉。
 */
if (import.meta.hot) {
  import.meta.hot.dispose(() => cache.clear())
}

/** 没有 Segmenter 的运行时(极老的浏览器 / 裁剪过的 JS 引擎):空白并进前一个词。 */
function splitFallback(text: string): readonly WordToken[] {
  const tokens: WordToken[] = []
  const re = /\S+|\s+/g
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const piece = match[0]
    if (tokens.length > 0 && /^\s+$/.test(piece)) {
      const prev = tokens[tokens.length - 1]!
      tokens[tokens.length - 1] = { start: prev.start, text: prev.text + piece }
    } else {
      tokens.push({ start: match.index, text: piece })
    }
  }
  return tokens
}
