import s from './Divider.module.css'

/**
 * `---` 分隔线(mdast `thematicBreak`)。零参数:没有内容,只有存在。
 */
export function Divider() {
  return <hr className={s.divider} />
}
