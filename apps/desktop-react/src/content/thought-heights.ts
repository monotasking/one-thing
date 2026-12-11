import { HeightBook } from '../ui/flip-height'


export const thoughtHeights = new HeightBook()

if (import.meta.hot) {
  import.meta.hot.dispose(() => thoughtHeights.reset())
}
