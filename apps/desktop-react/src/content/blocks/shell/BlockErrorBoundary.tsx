import { Component, type ErrorInfo, type ReactNode } from 'react'
import { recordCrash } from '../../../services/crash'


interface Props {
  where: string
  fallback: (error: Error) => ReactNode
  children: ReactNode
}

interface State {
  error: Error | null
}

export class BlockErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    recordCrash('boundary', this.props.where, error, {
      componentStack: info.componentStack?.split('\n').slice(0, 8).join('\n'),
    })
  }


  render(): ReactNode {
    const { error } = this.state
    if (error) return this.props.fallback(error)
    return this.props.children
  }
}
