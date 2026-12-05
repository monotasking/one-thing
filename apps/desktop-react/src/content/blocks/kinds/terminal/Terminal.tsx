import type { BlockModel } from '../../../model/blocks'
import s from './Terminal.module.css'

type TerminalModel = Extract<BlockModel, { kind: 'terminal' }>

export function Terminal({ model }: { model: TerminalModel }) {
  return (
    <div className={s.term} data-block-kind="terminal">
      <div className={s.head}>
        <span>Shell</span>
        {model.cwd && <span className={s.cwd}>{model.cwd}</span>}
      </div>
      <div className={s.body}>
        <div className={s.cmd}>
          <span className={s.prompt}>$</span>
          {model.command}
        </div>
        {model.output && <pre className={s.out}>{model.output}</pre>}
      </div>
      {model.status && (
        <div className={s.foot} data-tone={model.status.tone}>{model.status.text}</div>
      )}
    </div>
  )
}
