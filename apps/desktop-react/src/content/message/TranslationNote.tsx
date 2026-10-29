import { memo, useMemo } from 'react'
import { ChevronDown } from '../../components/icons'
import type { ProjectedTranslation } from '../../data/chat-view-types'
import { useT } from '../../i18n'
import { Fold, FoldBody, FoldTrigger } from '../../ui/Fold'
import { blockKey } from '../assemble/key'
import { BlockView } from '../blocks/BlockView'
import chat from '../ChatStream.module.css'
import { parseMarkdown } from '../markdown/parse'
import s from './TranslationNote.module.css'

/**
 * **回答下面那一段译文**(10-26;数据是新后端扩展「自动翻译」记在账本里的 `ext/translate/result`,经
 * `data/next/ext-view-translate.ts` 挂到那条回答上)。没开那只扩展就没有这一格,这一件根本不挂。
 *
 * 一行头(「译文 · 目标语言」+ 开合的箭头)加译文本身。译文缺省**展开**:开了自动翻译的人要读它;字是次一档的墨,
 * 不与原文抢。点头那一行收起,收起后只剩那一行。译文本身照原文的排法画(同一个 markdown 解析、同一张块注册表、
 * 同一份节奏表 —— 与 `viewer/kinds/markdown.tsx` 同一手),只是不流式。
 *
 * ── ① 生命周期 ── 挂载 = 这条回答收到了译文(一轮收场之后又多请一次模型,所以总是事后出现:外面套 `.lateRow` 软着陆)。
 * 跟着那条回答那一行走,卸载随行。开合是这一件自己的状态(`ui/Fold` 自持档)。无订阅、无计时器、无模块级副作用。
 * ── ② UI 生命状态 ── 只有 ready 一态(没有译文就不挂)。超量:译文与原文一样长,展开时整段在流里,收起只剩一行。
 * ── ③ UI 交互状态 ── 头那一行 rest / hover(底一档)/ focus(全局环)/ 开 / 合;正文可圈选(`ui/Fold` 的圈选守卫)。
 */
export const TranslationNote = memo(function TranslationNote({
  sessionId,
  messageId,
  translation,
}: {
  sessionId: string
  messageId: string
  translation: ProjectedTranslation
}) {
  const t = useT()
  const blocks = useMemo(() => parseMarkdown(translation.text), [translation.text])
  const origin = `${messageId}#translation`
  return (
    <Fold defaultOpen>
      <section className={s.note} data-testid="chat-translation" aria-label={t('chat.translation')}>
        <FoldTrigger className={s.head}>
          <span className={s.label}>{t('chat.translation')}</span>
          <span className={s.target}>{translation.target}</span>
          <ChevronDown className={s.chevron} strokeWidth={1.9} aria-hidden="true" />
        </FoldTrigger>
        <FoldBody className={`${chat.row} typeset ${s.body}`} data-testid="chat-translation-body">
          {blocks.map(({ block, offset }, index) => (
            <BlockView key={blockKey(origin, index, block, offset)} block={block} ctx={{ messageId: origin, streaming: false, sessionId }} />
          ))}
        </FoldBody>
      </section>
    </Fold>
  )
})
