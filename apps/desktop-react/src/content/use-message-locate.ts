import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { TOC_FLASH_MS } from '../components/motion'
import { useChatSourceOf } from '../data/chat-source'
import { reachChatWindow, useChatWindowVersion } from './chat-window'
import { geometryPortOf } from './viewport/geometry-port'
import { useLocateMessage } from './locate-message'
import { useT } from '../i18n'
import { notify } from '../services/notify'
import { scanAnchorNodes } from './anchor-nodes'

/**
 * 「落到某条消息」:滚过去 + 点亮。检索面点一条正文命中时,聊天区用它把
 * 那条消息带到眼前。
 *
 * ── 它为什么是一格状态,而不是一个函数调用 ──────────────────────────────
 * 发起的地方(检索面板点一行)与办得成的地方(聊天区那棵树)之间隔着**两件
 * 异步**:换会话要重开一次折叠(`chat-source.open`),折出来的消息要渲染成
 * DOM 才有锚点可滚。点下去那一刻这两件都还没发生 —— 所以那一下只能**留一格
 * 待办**(`content/locate-message.ts`),由这里在锚点真的出现时把它消掉。
 *
 * ── 消息按屏进之后多了一格(2026-09-10)──────────────────────────────────
 * 聊天区只渲染消息数组的一个后缀(尾窗 + 空闲往前补),所以「锚点不在树上」从此
 * 有两个意思。判据搬到**数据**那一侧:`reachChatWindow` 问的是「这份消息里有没有
 * 这条」—— 有就一定渲得出来(窗口是数据的后缀,够过去就有),于是记一格待办,
 * 等窗口扩过去 / 树重画之后再落一次;没有才是 `absent`,与从前那句「如实回 false,
 * 不去滚一个最近的位置」逐字同一条纪律。
 */
type LandOutcome =
  /** 落成了 */
  | 'done'
  /** 那条消息在,但此刻还没渲出来 —— 已经为它扩了窗,下一次提交再落 */
  | 'pending'
  /** 这棵树上没有这条消息 */
  | 'absent'

/**
 * 滚过去 + 点亮。**这一手只有一个产地** —— 检索面「落到某条消息」那一路。
 *
 * 09-02 抽出来之前它长在目录的 `pickTurn` 里,于是「落到消息」那一路只能抄一遍 ——
 * 抄的那一份迟早会漏掉「先清再点」那句(同一个类名不换,CSS 动画不会重放)。
 */
function useScrollToMessage(
  scrollRef: RefObject<HTMLDivElement | null>,
  setFlashMessageId: (id: string | null) => void,
  flashTimer: RefObject<ReturnType<typeof setTimeout> | null>,
  sessionId: string,
  messages: readonly { readonly id: string }[],
  windowVersion: number,
): (messageId: string) => LandOutcome {
  /** 真正那一手:此刻树上有就落,没有就答 false。 */
  const land = useCallback(
    (messageId: string) => {
      const el = scrollRef.current
      /*
       * 落点这一下**现扫**,不走缓存:它一次点击才跑一次(不在每帧的路上),而且
       * 它要的可能是一条刚被窗口扩出来的行 —— 现扫是它最直白的正确答案。
       */
      const node = el ? scanAnchorNodes(el).get(messageId) : undefined
      if (!el || !node) return false
      /*
       * ── 滚过去那一发经**那唯一的口**(G 线 P2-c)──────────────────────────
       * 从前这里直接 `el.scrollTo({ behavior: 'smooth' })`:它**不经过跟随状态机**,
       * 而那一支的判据是「`scrollTop` 比上一次小没小」—— 往下跳到一条离底还有半屏的
       * 消息上时它读成「没往回走」于是不翻档,状态机仍是 `pinned`,下一段 delta 到达
       * 时 RO 把人一把拽回底(正本 §13.1.1 末、§18.2)。收编之后由锚定器落位并
       * **当场重判一次档**;`behavior: 'smooth'` 一个字没变(平滑不许变瞬移)。
       *
       * 落点仍然由这里算 —— 这一句是「元素在文档里的位置」,与从前逐字相同;
       * 口够不着的地方(样例页 / 单测)缺省退回浏览器自己那一发,行为恒等。
       */
      const top = node.getBoundingClientRect().top - (el.getBoundingClientRect().top - el.scrollTop)
      geometryPortOf(sessionId).jump({ top, behavior: 'smooth' })
      // 先清再点,连点同一条时 CSS 动画才会重放(同一个类名不换是不会重来的)。
      setFlashMessageId(null)
      if (flashTimer.current) clearTimeout(flashTimer.current)
      const raf =
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame
          : (fn: () => void) => setTimeout(fn, 0)
      raf(() => {
        setFlashMessageId(messageId)
        flashTimer.current = setTimeout(() => setFlashMessageId(null), TOC_FLASH_MS)
      })
      return true
    },
    [scrollRef, setFlashMessageId, flashTimer, sessionId],
  )

  /** 还没落成的那一条(至多一格 —— 后一次点击顶掉前一次,与人的意思一致)。 */
  const pending = useRef<string | null>(null)

  const request = useCallback(
    (messageId: string): LandOutcome => {
      if (land(messageId)) {
        pending.current = null
        return 'done'
      }
      if (reachChatWindow(sessionId, messages, messageId) === 'absent') {
        pending.current = null
        return 'absent'
      }
      pending.current = messageId
      return 'pending'
    },
    [land, sessionId, messages],
  )

  /*
   * 窗口又扩了一次 / 树重画过一次 —— 该再试一次那格待办了。
   * 两个依赖各说一件事:`windowVersion` 说「按屏进那一侧摆出来的更多了」,
   * `messages` 说「折叠器那一侧又推了一次屏」。
   */
  useEffect(() => {
    const id = pending.current
    if (!id) return
    if (land(id)) pending.current = null
  }, [windowVersion, messages, land])

  // 换会话 = 那格待办作废(它说的是上一条会话里的某一行)。
  useEffect(() => () => void (pending.current = null), [sessionId])

  return request
}

/**
 * 检索面「落到某条消息」在聊天区的收尾:读那格待办,滚过去、点亮。
 *
 * @param sessionId 这一片聊天看的那条会话(由摆它的那片叶给)。
 * @param scrollRef 聊天滚动容器 —— 量坐标、滚过去都靠它。
 * @returns 正在高亮淡出的那条消息 id;null = 没有。
 */
export function useMessageLocate(
  sessionId: string,
  scrollRef: RefObject<HTMLDivElement | null>,
): string | null {
  const t = useT()
  const [flashMessageId, setFlashMessageId] = useState<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /*
   * 落点那一手要的两格事实:**这条会话的消息**(判「有没有这条」)与**窗口版本**
   * (「按屏进那一侧又摆出来一批了」)。
   */
  const foldMessages = useChatSourceOf(sessionId, (st) => st.messages)
  const windowVersion = useChatWindowVersion(sessionId)
  const scrollToMessage = useScrollToMessage(
    scrollRef,
    setFlashMessageId,
    flashTimer,
    sessionId,
    foldMessages,
    windowVersion,
  )

  useEffect(() => () => void (flashTimer.current && clearTimeout(flashTimer.current)), [])

  /*
   * ── 落到某条消息(09-02 正文检索)────────────────────────────────────────
   * 检索面点一条正文命中 = 进那条会话 + 滚到那条消息。两件事之间隔着两层异步
   * (换会话要重开折叠、折出来的消息要渲染成 DOM),所以点击那一下只留一格待办
   * (`content/locate-message.ts`),由这里在锚点真的出现时把它消掉。
   *
   * **判据是「这条会话的折叠落地了没有」**,不是猜一个延迟:
   *  · 当前会话还不是待办那条 → 等(`enterSession` 刚发生,ChatStream 还没 open);
   *  · 折叠没落地(status !== 'ready') → 等;
   *  · 落地了、锚点在 → 滚过去点亮,待办消掉;
   *  · 落地了、锚点不在 → **如实说**:进是进来了,那条消息不在这棵树上
   *    (被删 / 被压缩掉)。走 notify(info 级,进通知中心存档),
   *    而不是静默地把待办丢掉 —— 用户按了一下,总得知道结果。
   *
   * 依赖表里的 `foldMessages` 是**节拍**:它一变就说明树重画过一次,该再找一次锚点。
   */
  const locate = useLocateMessage((st) => st.request)
  const settleLocate = useLocateMessage((st) => st.settleLocate)
  const foldSessionId = useChatSourceOf(sessionId, (st) => st.sessionId)
  const foldStatus = useChatSourceOf(sessionId, (st) => st.status)
  useEffect(() => {
    if (!locate) return
    if (sessionId !== locate.sessionId) return
    if (foldSessionId !== locate.sessionId || foldStatus !== 'ready') return
    /*
     * 待办这一格**当场消掉**,三种结局都一样:落成了自不必说;`pending` 是
     * 「那条消息在,窗口正在够过去」—— 落点那一手自己记着,一定会落下去,
     * 不该把跨组件那格待办也留着(留着的话下一次树重画会再跑一遍整条判断)。
     * 只有 `absent` 才多说一句:进是进来了,那条消息不在这棵树上。
     */
    const outcome = scrollToMessage(locate.messageId)
    settleLocate(locate.token)
    if (outcome !== 'absent') return
    notify({
      level: 'info',
      source: 'search.open',
      title: t('search.messageGone'),
    })
  }, [
    locate,
    sessionId,
    foldSessionId,
    foldStatus,
    foldMessages,
    scrollToMessage,
    settleLocate,
    t,
  ])

  return flashMessageId
}
