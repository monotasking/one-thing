import { useMemo } from 'react'
import { resolveLang } from '../i18n'
import { useStageStore } from '../stage/store'

/** 一个时刻写成「月-日 时:分」(跟着界面语言)。任务面与定时那一节共用。 */
export function useTimeOf(): (ms: number) => string {
  const locale = useStageStore((st) => st.locale)
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(resolveLang(locale), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    return (ms: number) => format.format(new Date(ms))
  }, [locale])
}

/** 只要「时:分:秒」(过程那一列)。 */
export function useClockOf(): (ms: number) => string {
  const locale = useStageStore((st) => st.locale)
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(resolveLang(locale), { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    return (ms: number) => format.format(new Date(ms))
  }, [locale])
}
