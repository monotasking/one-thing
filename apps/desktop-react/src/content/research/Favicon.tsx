import { useEffect, useState } from 'react'
import { faviconGradient, faviconLetter, faviconUrl } from './site-face'
import s from './Research.module.css'

export function Favicon({ domain, size = 'sm' }: { domain: string; size?: 'sm' | 'md' }) {
  const src = faviconUrl(domain)
  const [shown, setShown] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setShown(false)
    setFailed(false)
  }, [domain])

  const cls = [
    s.favicon,
    size === 'md' ? s.faviconMd : s.faviconSm,
    shown ? s.faviconLoaded : s.faviconFallback,
    shown ? '' : s[`face${faviconGradient(domain)}`],
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <span className={cls} aria-hidden="true">
      {!shown && faviconLetter(domain)}
      {src && !failed && (
        <img
          className={s.faviconImg}
          src={src}
          loading="lazy"
          decoding="async"
          alt=""
          onLoad={(event) => {
            if (event.currentTarget.naturalWidth > 0) setShown(true)
            else setFailed(true)
          }}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  )
}

export function FaviconStack({ domains }: { domains: readonly string[] }) {
  const shown = domains.slice(0, MAX_STACK)
  if (shown.length === 0) return null
  return (
    <span className={s.stack}>
      {shown.map((domain, index) => (
        <span className={s.stackItem} key={`${domain}#${index}`}>
          <Favicon domain={domain} />
        </span>
      ))}
    </span>
  )
}

const MAX_STACK = 3
