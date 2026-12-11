export function MathHtml({
  html,
  display,
  className,
}: {
  html: string
  display: boolean
  className?: string
}) {
  if (!display) return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />
}
