import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { defaultMiniDeps, MiniSource } from '../../data/next/computer-mini-next'
import { computerHolderSource } from '../../data/computer-source'
import { nextApi } from '../../data/next/next-connection'
import { nextStream } from '../../data/next/next-stream'
import { useT } from '../../i18n'
import s from './ComputerAskPreview.module.css'

/** 电脑操控那三种授权卡的效果名(与后端 computer 扩展同名)。 */
const COMPUTER_ASK_TYPES = new Set(['computer_view', 'computer_act', 'computer_consequential', 'computer_foreground'])

export function isComputerAskType(type: string): boolean {
  return COMPUTER_ASK_TYPES.has(type)
}

/**
 * **授权卡上看得见目标**(电脑操控第三期,设计文档「新增护栏」第一行):电脑操控问「要不要做这一步」时,
 * 卡上带那一刻的截图,onething 的鼠标停在要点的位置、目标元素描框 —— 与操控小窗口画的是同一帧、同一个点。
 *
 * 只在卡还在等你答的时候画;那一步还没有截图(第一次看一个 app 时)就什么都不画。
 * 它自己订 computer.activity,卡没了就退订(不在主窗口常驻取帧)。
 */
export function ComputerAskPreview({ title }: { title: string }) {
  const [source] = useState(() => (computerHolderSource() ? new MiniSource(defaultMiniDeps(nextApi, nextStream)) : null))
  useEffect(() => {
    source?.start()
    return () => source?.close()
  }, [source])
  if (!source) return null
  return <Preview source={source} title={title} />
}

function Preview({ source, title }: { source: MiniSource; title: string }) {
  const t = useT()
  const state = useSyncExternalStore(source.subscribe, () => source.state)
  const { activity, frame } = state
  // 只认「等你确认的就是这一步」:同一时刻只有一个会话在操控,卡的标题里写着那一步在做什么。
  if (activity === null || frame === null || activity.phase !== 'asking' || activity.frame !== frame.id || !title.includes(activity.text)) return null
  // 截图与 svg 用同一个视框(帧上的像素),后端给的作用点与元素框直接画,不用换算。
  const box = { width: frame.width, height: frame.height }
  const point = activity.point
  const target = activity.box
  return (
    <div className={s.preview} style={{ '--frame-w': box.width, '--frame-h': box.height } as CSSProperties} aria-hidden="true">
      <img className={s.frame} src={frame.url} alt="" draggable={false} />
      <svg className={s.marks} viewBox={`0 0 ${box.width} ${box.height}`} preserveAspectRatio="xMidYMid meet">
        {target ? <rect className={s.target} x={target.x} y={target.y} width={target.width} height={target.height} /> : null}
        {point ? <circle className={s.point} cx={point.x} cy={point.y} r={Math.max(box.width, box.height) / 60} /> : null}
      </svg>
      <span className={s.caption}>{t('computer.mini.frameAlt', { app: activity.app })}</span>
    </div>
  )
}
