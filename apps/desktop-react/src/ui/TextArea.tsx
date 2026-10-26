import type { Ref, TextareaHTMLAttributes } from 'react'
import s from './TextArea.module.css'

/**
 * **多行输入**(10-26 立件;第一批消费方:任务面「翻译审校」的原文框与「等你确认」那一步的备注框)。
 *
 * 皮与 `ui/Input` 同一张配方:抬升面的底、line-1 边、r-2 圆角、hover 只升一档边线不涂底、错误只换边色、disabled 整体降一档;
 * 焦点环同样由载体规则画(外框自述 `data-focus-ring="text"`,填错了挂 `data-focus-ring-tone="danger"`),这里一个环都不写。
 * 差别只有两格:高度由 `rows` 定(行高 × 行数 + 上下内边距),用户能往下拉高(`resize: vertical`),不能拉宽 —— 拉宽会撑破
 * 放它的那一列。
 *
 * 受控:值在调用方手里,打字只把新值交出去(与 `Input` 同一条判据,测试钉着)。名字(`aria-label` / `<label>`)由调用方给,
 * 件里不落任何文案。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * 生命周期:无订阅、无计时器、无模块级副作用。UI 生命状态:不取数,只有「有字 / 空(画 placeholder)」。
 * UI 交互状态:rest / hover(边线升一档)/ focus(载体规则画环)/ invalid(红边)/ disabled(降一档、不可改)。
 */
interface TextAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> {
  ref?: Ref<HTMLTextAreaElement>
  value: string
  onValueChange: (value: string) => void
  /** 边色转 danger。说明文字由调用方画在下面。 */
  invalid?: boolean
}

export function TextArea({ value, onValueChange, invalid, className, disabled, rows = 4, ...rest }: TextAreaProps) {
  const cls = [s.field, invalid ? s.invalid : '', disabled ? s.disabled : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <div className={cls} data-focus-ring="text" data-focus-ring-tone={invalid ? 'danger' : undefined}>
      <textarea
        className={s.input}
        value={value}
        rows={rows}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        onChange={(event) => onValueChange(event.target.value)}
        {...rest}
      />
    </div>
  )
}
