import { useEffect } from 'react'
import { chooseBackend } from './backends'
import { createQuery, useQuery, type Query } from './kernel'
import { NextComputerHolder, type ComputerHolder } from './next/computer-next'

const built: { current?: NextComputerHolder } = {}

const nextHolder = (): NextComputerHolder => (built.current = new NextComputerHolder())

/** 电脑操控只在新后端上有;旧后端答 undefined,那一格不画。 */
export function computerHolderSource(): NextComputerHolder | undefined {
  return chooseBackend({ next: nextHolder })
}

export function useComputerHolder(): ComputerHolder | null {
  const source = computerHolderSource()
  const query = source?.holder
  useEffect(() => {
    void query?.ensure()
  }, [query])
  const { data } = useQuery(query ?? NO_HOLDER)
  return source ? data ?? null : null
}

const NO_HOLDER: Query<ComputerHolder | null> = createQuery<ComputerHolder | null>('computer.none', async () => null)

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    built.current?.close()
    built.current = undefined
  })
}
