import { useEffect, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Folder } from '../../components/icons'
import { pickDirectoryNative } from '../../data/dialog-port'
import { useT } from '../../i18n'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Input } from '../../ui/Input'
import { useListSelection } from '../../ui/a11y/list-selection'
import { dirHeadOf } from '../sidebar-model'
import s from './SessionSidebar.module.css'

/**
 * **「新编程会话」/「换工作目录」那一问**(S4-b 笔 5,样例页的同名对话框)。
 *
 * 新建跟着列表的模式走(交接 U54 ③):编程模式下点「新编程会话…」先选目录 —— 列表里已有的目录一行一个
 * (目录名 + 完整路径),或「其他位置…」(系统选目录对话框;这台客户端没有对话框时就地换成一只路径输入框,
 * 样例页那一形)。会话行菜单里的「换工作目录…」是同一张表,只是不列它现在那个目录、按钮说「换过去」。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 *  ① 生命周期:`open` 由列表那一层持有;开出来时选中位清空、路径框收起;`ui/Dialog` 管焦点圈禁与 Esc,
 *     焦点开出来落在面板上(它没有 restingTarget),↹ 进列表;
 *  ② UI 生命状态:列表里有目录 / 一个都没有(那一节不画,只剩「其他位置…」);
 *  ③ UI 交互状态:目录行 rest / hover(纯 CSS)/ 选中(键盘 ↑↓ 或点击,`useListSelection`,hover 不改它);
 *     主按钮没选中时禁着,点下去到结局回来之间禁着并换字(临时手写:这一口不是 kernel 的 mutation,
 *     结局是调用方交回来的布尔 —— `true` 就关,`false` 留着让人换一个)。
 */
export function CodingDirDialog({
  open,
  variant,
  dirs,
  sessionTitle,
  onPick,
  onClose,
}: {
  open: boolean
  variant: 'new' | 'move'
  /** 可选的目录(按列表里组的先后;「换」那一形已经去掉了它现在那个)。 */
  dirs: readonly string[]
  /** 「换」那一形:那条会话的名字(说明里点名)。 */
  sessionTitle?: string
  /** 挑定了。答 `true` = 办成了(关),`false` = 没办成(留着)。 */
  onPick: (path: string) => Promise<boolean>
  onClose: () => void
}) {
  const t = useT()
  const [picked, setPicked] = useState<number | null>(null)
  const [otherOpen, setOtherOpen] = useState(false)
  const [otherPath, setOtherPath] = useState('')
  const [pending, setPending] = useState(false)

  // 每次开出来都是一次新的选择:上一次的选中位与路径框不留。
  useEffect(() => {
    if (!open) return
    setPicked(null)
    setOtherOpen(false)
    setOtherPath('')
    setPending(false)
  }, [open])

  const selection = useListSelection({
    count: dirs.length,
    active: picked ?? 0,
    onActiveChange: (index) => setPicked(index),
    homeEnd: true,
  })

  const target = otherOpen ? otherPath.trim() : picked === null ? '' : (dirs[picked] ?? '')

  const commit = async (path: string) => {
    if (!path || pending) return
    setPending(true)
    const done = await onPick(path)
    setPending(false)
    if (done) onClose()
  }

  const onListKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void commit(target)
      return
    }
    // 还没选过时第一下方向键落在第一行(原语从「当前位」走一步,而这时还没有当前位)。
    if (picked === null && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      if (dirs.length > 0) setPicked(0)
      return
    }
    if (selection.handleKey(e.key)) e.preventDefault()
  }

  const pickOther = async () => {
    const outcome = await pickDirectoryNative({ title: t('sessionSidebar.otherDirTitle') })
    if (outcome.kind === 'picked') void commit(outcome.path)
    else if (outcome.kind === 'unavailable') setOtherOpen(true)
  }

  const move = variant === 'move'
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(move ? 'sessionSidebar.moveTitle' : 'sessionSidebar.newCodingTitle')}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!target || pending}
            aria-busy={pending || undefined}
            data-testid="coding-dir-confirm"
            onClick={() => void commit(target)}
          >
            {pending
              ? t('common.working')
              : t(move ? 'sessionSidebar.moveConfirm' : 'sessionSidebar.newCodingConfirm')}
          </Button>
        </>
      }
    >
      <div className={s.dialog} data-testid="coding-dir-dialog">
        <p className={s.dialogText}>
          {move ? t('sessionSidebar.moveBody', { name: sessionTitle ?? '' }) : t('sessionSidebar.newCodingBody')}
        </p>
        {dirs.length > 0 && (
          <>
            <div className={s.dialogLabel} id="coding-dir-list-label">
              {t('sessionSidebar.listedDirs')}
            </div>
            <div
              className={s.dirList}
              role="listbox"
              tabIndex={0}
              aria-labelledby="coding-dir-list-label"
              aria-activedescendant={picked === null || otherOpen ? undefined : `coding-dir-${picked}`}
              data-focus-ring="within"
              onKeyDown={onListKey}
            >
              {dirs.map((dir, index) => {
                const head = dirHeadOf(dir, 'name')
                const on = !otherOpen && picked === index
                return (
                  /* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus --
                   * activedescendant 形的列表框:键盘由列表框那一格接(↑↓ / ↵),项本身故意不可聚焦、不各占 Tab 位。 */
                  <div
                    key={dir}
                    id={`coding-dir-${index}`}
                    ref={selection.rowRef(index)}
                    className={s.dirRow}
                    role="option"
                    aria-selected={on}
                    data-testid={`coding-dir-${dir}`}
                    onClick={() => {
                      setOtherOpen(false)
                      setPicked(index)
                    }}
                  >
                    <Folder className={s.dirIcon} strokeWidth={1.75} aria-hidden="true" />
                    <span className={s.dirText}>
                      <span className={s.dirName}>{head.name}</span>
                      <span className={s.dirPath}>{dir}</span>
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        )}
        <div className={s.dirOther}>
          {otherOpen ? (
            <Input
              size="md"
              value={otherPath}
              onValueChange={setOtherPath}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                void commit(otherPath.trim())
              }}
              placeholder={t('sessionSidebar.otherDirPlaceholder')}
              aria-label={t('sessionSidebar.otherDirLabel')}
            />
          ) : (
            <Button data-testid="coding-dir-other" onClick={() => void pickOther()}>
              {t('sessionSidebar.otherDir')}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
