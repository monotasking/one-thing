import { useT } from '../../i18n'
import { splitPath } from '../../ui/PathText'
import type { CompareShape } from './compare-layout'
import type { CompareSource, ListedFile } from './compare-source'
import s from './CompareView.module.css'

const SHORT_COMMIT = 7

function Head({ path, version }: { path: string | null; version: string }) {
  const { dir, name } = splitPath(path ?? '')
  return (
    <div className={s.head}>
      {path !== null && (
        <span className={s.path}>
          <bdi>
            {dir && <span className={s.dir}>{`${dir}/`}</span>}
            <b>{name}</b>
          </bdi>
        </span>
      )}
      <span className={s.version}>{version}</span>
    </div>
  )
}

export function CompareHeads({ file, source, shape, mapped }: { file: ListedFile; source: CompareSource; shape: CompareShape; mapped: boolean }) {
  const t = useT()
  const named = (commit: string | null) => (commit === null ? t('compare.now') : commit.slice(0, SHORT_COMMIT))
  const before = source.before.commit === null ? t('compare.nothing') : named(source.before.commit)
  const after = named(source.after.commit)
  const heads = () => {
    if (shape === 'split') {
      return (
        <>
          <Head path={file.from ?? file.path} version={before} />
          <Head path={file.from === null ? null : file.path} version={after} />
        </>
      )
    }
    const version = shape === 'merged' ? `${before} → ${after}` : file.change === 'deleted' ? t('compare.deleted', { version: before }) : t('compare.added', { version: after })
    return <Head path={file.path} version={version} />
  }
  return (
    <div className={s.heads} data-shape={shape} data-mapped={mapped ? '' : undefined} data-testid="compare-heads">
      {heads()}
    </div>
  )
}
