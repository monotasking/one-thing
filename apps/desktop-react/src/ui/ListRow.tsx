import { createContext, useContext } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { ButtonBase } from './ButtonBase'
import s from './ListRow.module.css'

export type ListRowSize = 'sm' | 'md'
export type ListRowGroupLook = 'gaps' | 'divided' | 'boxed'

const GroupSize = createContext<ListRowSize | null>(null)

export interface ListRowGroupProps extends HTMLAttributes<HTMLDivElement> {
  look?: ListRowGroupLook
  size?: ListRowSize
  label?: string
  children: ReactNode
}

export function ListRowGroup({
  look = 'gaps',
  size = 'sm',
  label,
  className,
  children,
  ...rest
}: ListRowGroupProps) {
  return (
    <GroupSize.Provider value={size}>
      <div
        {...rest}
        role="list"
        aria-label={label}
        data-look={look}
        data-size={size}
        className={className ? `${s.group} ${className}` : s.group}
      >
        {children}
      </div>
    </GroupSize.Provider>
  )
}

interface ListRowCommon extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'onClick'> {
  media?: ReactNode
  title: ReactNode
  description?: ReactNode
  meta?: ReactNode
  size?: ListRowSize
  children?: ReactNode
}

interface StaticListRowProps extends ListRowCommon {
  actions?: ReactNode
  onClick?: never
  expanded?: never
}

interface PressableListRowProps extends ListRowCommon {
  onClick: () => void
  expanded?: boolean
  actions?: never
}

export type ListRowProps = StaticListRowProps | PressableListRowProps

type AnyListRowProps = ListRowCommon & {
  actions?: ReactNode
  onClick?: () => void
  expanded?: boolean
}

export function ListRow(props: ListRowProps) {
  const groupSize = useContext(GroupSize)
  const {
    media,
    title,
    description,
    meta,
    size,
    actions,
    onClick,
    expanded,
    className,
    children,
    ...rest
  } = props as AnyListRowProps

  const body = (
    <>
      {media != null ? <span className={s.media}>{media}</span> : null}
      <span className={s.text}>
        <span className={s.title}>{title}</span>
        {description != null ? <span className={s.description}>{description}</span> : null}
      </span>
      {meta != null ? <span className={s.meta}>{meta}</span> : null}
      {actions != null ? <span className={s.actions}>{actions}</span> : null}
    </>
  )

  return (
    <div
      {...rest}
      role={groupSize !== null ? 'listitem' : undefined}
      data-size={size ?? groupSize ?? 'sm'}
      className={className ? `${s.item} ${className}` : s.item}
    >
      {onClick ? (
        <ButtonBase className={`${s.row} ${s.pressable}`} aria-expanded={expanded} onClick={onClick}>
          {body}
        </ButtonBase>
      ) : (
        <div className={s.row}>{body}</div>
      )}
      {children != null ? <div className={s.foot}>{children}</div> : null}
    </div>
  )
}
