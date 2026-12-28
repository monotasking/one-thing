import s from './Switch.module.css'

interface SwitchProps {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  dormant?: boolean
  label?: string
  className?: string
  size?: 'sm' | 'md'
}

export function Switch({ checked, onChange, disabled, dormant, label, className, size = 'md' }: SwitchProps) {
  const cls = [s.track, size === 'sm' ? s.sm : '', checked ? s.on : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled || dormant}
      data-dormant={dormant ? '' : undefined}
      className={cls}
      data-focus-ring-tone={checked ? 'on-accent' : undefined}
      onClick={() => onChange(!checked)}
    >
      <span className={s.knob} aria-hidden="true" />
    </button>
  )
}

export function SwitchFace({ checked, size = 'md' }: Pick<SwitchProps, 'checked' | 'size'>) {
  return (
    <span className={[s.track, size === 'sm' ? s.sm : '', checked ? s.on : ''].filter(Boolean).join(' ')} data-switch-face="" aria-hidden="true">
      <span className={s.knob} />
    </span>
  )
}
