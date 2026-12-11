import { HeightBook } from '../../ui/flip-height'


export const cardHeights = new HeightBook()

if (import.meta.hot) {
  import.meta.hot.dispose(() => cardHeights.reset())
}
