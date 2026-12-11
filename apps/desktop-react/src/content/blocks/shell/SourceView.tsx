import s from './SourceView.module.css'

export function SourceView({ source }: { source: string }) {
  return <pre className={s.source}>{source}</pre>
}
