import type { GitFileView, GitStatusView } from './changes-source'

export interface ChangesBackend {
  status(root: string): Promise<GitStatusView>
  file(root: string, path: string): Promise<GitFileView>
  watch(onStale: (repoRoot: string | null) => void): () => void
}
