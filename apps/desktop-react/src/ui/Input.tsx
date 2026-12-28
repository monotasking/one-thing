import type { InputHTMLAttributes, MouseEvent, ReactNode, Ref, TextareaHTMLAttributes } from 'react'
import { focusElement } from '../focus/target'
import s from './Input.module.css'

/**
 * 规范画布「控件 · 输入」板的唯一实现。
 *
 * 板上写的是**一档高 34**、r-2、底 = 抬升面(比区域面高一层)、内边距 12、字 13;
 * hover 只把边线升一档(line-1 → line-2)不涂底;聚焦 = accent 边 + 同一枚焦点柔环;
 * 错误只换边色;disabled 整体降 0.45。这些逐条照抄。
 *
 * 焦点环的例外:全局规矩是「焦点环只在 :focus-visible」,文本输入类是那条规矩的
 * 例外 —— 鼠标点进输入框也要亮环,因为「光标现在在这里」本来就该被看见。
 *
 * 它不认识业务:没有 label、没有错误文案、没有 aria-label 默认值,
 * 全部由调用方传进来(文案归 i18n,组件里不落字面)。
 *
 * ── 键盘表(A11y 线 · A2)───────────────────────────────────────────────
 *   Tab               进出(原生 <input>)
 *   其余              全归原生:选词、行内移动、撤销 —— 一个都不许自造
 *   焦点环             载体 `data-focus-ring="text"`,写在外壳 `.field` 上:环画在
 *                     看得见的外框上、鼠标点进来也亮、里面那个 `<input>` 不画 ——
 *                     三句话都由 styles/global.css 那一组规则说,这件只自述角色
 * 无障碍名:`aria-label` / `aria-labelledby` 经 InputHTMLAttributes 透传,
 * 由调用方给;`invalid` 会落成 `aria-invalid`,读屏软件据此说「这里填错了」。
 * ──────────────────────────────────────────────────────────────────────
 */
export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> {
  /**
   * 那只 `<input>` 本身(T2 补口,与 `ui/IconButton.ref` 逐字同一条判据)。
   *
   * React 19 里 `ref` 就是一个普通 prop,经 `...rest` 落到 `<input>` 上本来就通;
   * 缺的只是**类型** —— `InputHTMLAttributes` 上没有 `ref`。消费方要它做的是
   * 「任意时刻把光标送回这只框」(终端查找行的 ⌘F 再按一下),那件事 `autoFocus`
   * 答不了:它只管第一次挂载。
   */
  ref?: Ref<HTMLInputElement>
  value: string
  onValueChange: (v: string) => void
  size?: 'sm' | 'md' | 'lg'
  /**
   * 形。缺省 `field` = 表单里那一格(白底 + 1px 边 + r-2)。
   *
   * `bare` 是**行内**那一形(2026-10-28 用户拍板保留的两个形之一):透明底、无边、
   * r-1、内衬 8、图标槽 16 —— 与它旁边那些会话行 / 导航行同一套几何,所以
   * 「点开搜索」不再看起来像换了个控件。hover 与落焦各上一档薄膜(用户:「先保持」)。
   *
   * 比稿时还有过第三形 `fill`(常态一档底色),**没有留下**:搜索那一族由 `bare`
   * 一个形覆盖,再多一档就只是多一种要维护的观感。
   *
   * 两个形共用同一份皮与状态规则(`Input.module.css` 的 `.field`,形只赋值);
   * 焦点载体、`invalid`、`disabled` 一个字都不变。圆角读 `--input-radius`,
   * 宿主想跟自己的格走(改名框跟标签格)就在身上设一格。
   */
  variant?: 'field' | 'bare' | 'line' | 'inline'
  wrap?: boolean
  atRest?: 'hint' | 'value' | 'ask' | 'dim'
  /** 边色转 danger。说明文字由调用方画在下面 —— 输入框只表达「这里错了」。 */
  invalid?: boolean
  /** 左槽:图标。给了就占位,不给一个像素都不占。 */
  prefix?: ReactNode
  /** 右槽:图标或单位。 */
  suffix?: ReactNode
  /**
   * 右槽的**可交互**那一档(09-02 批 12 补口)。
   *
   * `prefix` / `suffix` 两槽都包在 `aria-hidden="true"` 的壳里 —— 它们装的是
   * 装饰(一枚图标、一个单位),报出来只会是没名字的噪音节点。但**一颗钮不是
   * 装饰**:把它塞进 `suffix`,axe 的 `aria-hidden-focus` 当场判红(一个能拿到
   * 焦点的东西藏在无障碍树外面,读屏用户 Tab 到了却听不见它是什么)。
   *
   * 所以开的是**第三槽**而不是「把 suffix 的 aria-hidden 摘掉」:两者要回答的
   * 是同一个问题的两个答案,合成一格就等于让每个消费方自己去猜这一次该报不该报。
   * 判据一句:**这一格能不能被点 / 被聚焦**?能就走 `action`。
   * 今天唯一的消费者是 `ui/SecretInput` 的那颗眼睛钮。
   */
  action?: ReactNode
}

export function Input({
  value,
  onValueChange,
  size = 'md',
  variant = 'field',
  wrap = false,
  atRest = 'hint',
  invalid,
  prefix,
  suffix,
  action,
  className,
  disabled,
  ...rest
}: InputProps) {
  const cls = [
    s.field,
    s[size],
    variant === 'field' ? '' : variant === 'line' ? `${s.bare} ${s.line}` : s[variant],
    invalid ? s.invalid : '',
    disabled ? s.disabled : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className={cls}
      data-focus-ring="text"
      data-rest={variant === 'inline' ? atRest : undefined}
      onMouseDown={variant === 'inline' ? focusField : undefined}
      /* 填错了:让配方把边线那一格换成 --danger(不然落焦时红边会被 accent 边盖掉)。 */
      data-focus-ring-tone={invalid ? 'danger' : variant === 'line' ? 'line' : undefined}
    >
      {prefix && (
        <span className={s.slot} aria-hidden="true">
          {prefix}
        </span>
      )}
      {wrap ? (
        <textarea
          rows={1}
          value={value}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          {...(rest as unknown as TextareaHTMLAttributes<HTMLTextAreaElement>)}
          className={`${s.input} ${s.wrap}`}
          onChange={(e) => onValueChange(e.target.value.replace(/[\r\n]+/g, ''))}
        />
      ) : (
        <input
          className={s.input}
          value={value}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          onChange={(e) => onValueChange(e.target.value)}
          {...rest}
        />
      )}
      {suffix && (
        <span className={s.slot} aria-hidden="true">
          {suffix}
        </span>
      )}
      {/* 可交互那一槽:**不包 aria-hidden**(见 props 上那段判据)。 */}
      {action && <span className={s.action}>{action}</span>}
    </div>
  )
}

function focusField(event: MouseEvent<HTMLDivElement>) {
  if (!(event.target instanceof Element) || event.target.closest('input, textarea, button')) return
  event.preventDefault()
  focusElement(event.currentTarget.querySelector<HTMLElement>('input, textarea'))
}
