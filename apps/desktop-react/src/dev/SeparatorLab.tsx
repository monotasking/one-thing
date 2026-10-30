import { Separator } from '../ui/Separator'
import s from './SeparatorLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

export function SeparatorLab() {
  return (
    <ExampleWrapper>
      <Example title="Horizontal">
        <div className={s.stackLg}>
          <div className={s.stackSm}>
            <div className={s.heading}>shadcn/ui</div>
            <div className={s.muted}>The Foundation for your Design System</div>
          </div>
          <Separator />
          <div>A set of beautifully designed components that you can customize, extend, and build on.</div>
        </div>
      </Example>
      <Example title="Vertical">
        <div className={s.row}>
          <div>Blog</div>
          <Separator orientation="vertical" />
          <div>Docs</div>
          <Separator orientation="vertical" />
          <div>Source</div>
        </div>
      </Example>
      <Example title="Vertical Menu">
        <div className={s.menu}>
          <div className={s.stackSm}>
            <span className={s.strong}>Settings</span>
            <span className={s.mutedXs}>Manage preferences</span>
          </div>
          <Separator orientation="vertical" />
          <div className={s.stackSm}>
            <span className={s.strong}>Account</span>
            <span className={s.mutedXs}>Profile & security</span>
          </div>
          <Separator orientation="vertical" />
          <div className={s.stackSm}>
            <span className={s.strong}>Help</span>
            <span className={s.mutedXs}>Support & docs</span>
          </div>
        </div>
      </Example>
      <Example title="In List">
        <div className={s.stackList}>
          <dl className={s.dl}>
            <dt>Item 1</dt>
            <dd className={s.muted}>Value 1</dd>
          </dl>
          <Separator />
          <dl className={s.dl}>
            <dt>Item 2</dt>
            <dd className={s.muted}>Value 2</dd>
          </dl>
          <Separator />
          <dl className={s.dl}>
            <dt>Item 3</dt>
            <dd className={s.muted}>Value 3</dd>
          </dl>
        </div>
      </Example>
    </ExampleWrapper>
  )
}
