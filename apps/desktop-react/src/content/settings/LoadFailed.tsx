import { CircleAlert } from '../../components/icons'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../../ui/Alert'
import { Button } from '../../ui/Button'

export function LoadFailed({
  title,
  error,
  retryLabel,
  busy,
  onRetry,
  testId,
}: {
  title: string
  error?: string | undefined
  retryLabel: string
  busy?: boolean
  onRetry: () => void
  testId?: string
}) {
  return (
    <Alert variant="destructive" data-testid={testId}>
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      {error ? <AlertDescription>{error}</AlertDescription> : null}
      <AlertAction>
        <Button size="xs" disabled={busy} onClick={onRetry}>{retryLabel}</Button>
      </AlertAction>
    </Alert>
  )
}
