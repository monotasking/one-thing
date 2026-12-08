import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react'
import { recordCrash } from '../services/crash'
import { translate, resolveLang, type Lang } from '../i18n'
import { useStageStore } from '../stage/store'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import s from './ErrorBoundary.module.css'


type Props = {
  where: string
  children: ReactNode
}

type State = {
  error: Error | null
  remountKey: number
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, remountKey: 0 }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    recordCrash('boundary', this.props.where, error, {
      componentStack: info.componentStack?.split('\n').slice(0, 8).join('\n'),
    })
  }

  private retry = (): void => {
    this.setState((prev) => ({ error: null, remountKey: prev.remountKey + 1 }))
  }

  render(): ReactNode {
    const { error, remountKey } = this.state
    if (!error) {
      return <Fragment key={remountKey}>{this.props.children}</Fragment>
    }
    const lang: Lang = resolveLang(useStageStore.getState().locale)
    const t = (key: Parameters<typeof translate>[1]) => translate(lang, key)

    return (
      <Card size="md"
        className={s.errorCard}
        role="alert"
        data-testid={`error-card-${this.props.where}`}
      >
        <div className={s.head}>
          <span className={s.title}>{t('error.title')}</span>
          <span className={s.where}>{this.props.where}</span>
        </div>
        <p className={s.hint}>{t('error.hint')}</p>
        <div className={s.actions}>
          <Button
            variant="primary"
            onClick={this.retry}
            data-testid={`error-retry-${this.props.where}`}
          >
            {t('error.retry')}
          </Button>
        </div>
        <details className={s.detail}>
          <summary className={s.summary}>{t('error.detail')}</summary>
          <pre className={s.stack}>{`${error.name}: ${error.message}\n${error.stack ?? ''}`}</pre>
        </details>
      </Card>
    )
  }
}
