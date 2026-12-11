import { openLink } from '../link-open'

export async function openSourceUrl(url: string): Promise<boolean> {
  return openLink(url)
}
