import { usePanelVisibility } from '../../content/visibility'

export function useExposeLive(): boolean {
  return usePanelVisibility().interactive
}
