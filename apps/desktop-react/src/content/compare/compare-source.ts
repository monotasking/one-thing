import { useEffect, useMemo } from 'react'
import { fileQueryOf, statusQuery, useChangesLive, useFileLive } from '../../data/changes-source'
import type { GitFileStatus, GitFileText } from '../../data/changes-source'
import { GIT_WORKTREE, gitChangesQuery, gitFileQuery, gitPictureQuery, gitRefsQuery, useGitLive } from '../../data/git-source'
import { useQuery } from '../../data/kernel'
import type { Query } from '../../data/kernel'
import { extensionOf } from '../../data/file-icons'
import { baseNameOf } from '../../data/files-source'
import { useViewerSource } from '../../data/viewer-source'
import { VIEWER_KINDS } from '../../data/viewer-kinds'
import { treeFileRows } from '../git/git-file-rows'
import type { GitChangesPlace } from '../kinds/git-changes-ref'

export type FileChange = GitFileStatus

export interface ListedFile {
  readonly path: string
  readonly from: string | null
  readonly change: FileChange
}

export interface CompareVersion {
  readonly text: GitFileText | null
  readonly picture: Query<string | null> | null
  readonly commit: string | null
}

export interface CompareSource {
  readonly files: readonly ListedFile[] | null
  readonly filesCut: boolean
  readonly file: ListedFile | null
  readonly before: CompareVersion
  readonly after: CompareVersion
  readonly ready: boolean
  readonly error: string | null
  readonly retry: () => void
  readonly root: string | null
}

const NOWHERE = ''
const PICTURE_EXTENSIONS = new Set(VIEWER_KINDS.find((spec) => spec.kind === 'image')?.exts.filter((extension) => extension !== 'svg'))

const isPicture = (path: string): boolean => PICTURE_EXTENSIONS.has(extensionOf(baseNameOf(path)))

const NONE_CLOSED: ReadonlySet<string> = new Set()

const inTreeOrder = (files: readonly ListedFile[]): ListedFile[] => treeFileRows(files, NONE_CLOSED).flatMap((row) => (row.kind === 'file' ? [row.file] : []))

function chosenOf(files: readonly ListedFile[] | null, wanted: string | null): ListedFile | null {
  if (files === null) return null
  return wanted === null ? (files[0] ?? null) : (files.find((file) => file.path === wanted) ?? null)
}

function useDraftPaths(root: string | null): readonly string[] {
  const joined = useViewerSource((state) => {
    if (root === null) return ''
    return Object.entries(state.instances)
      .filter(([path, { edit }]) => edit.draft !== null && path.startsWith(`${root}/`))
      .map(([path]) => path.slice(root.length + 1))
      .join('\0')
  })
  return useMemo(() => (joined === '' ? [] : joined.split('\0')), [joined])
}

function withTyped(work: GitFileText | null, draft: string | null | undefined): GitFileText | null {
  return draft == null ? work : { text: draft, binary: false, truncated: false, bytes: draft.length }
}

export function useWorktreeSource({ workdir }: GitChangesPlace, wanted: string | null): CompareSource {
  useChangesLive(workdir)
  const status = useQuery(statusQuery.get(workdir))
  const root = status.data?.root ?? null
  const typed = useDraftPaths(root)
  const files = useMemo(() => {
    if (!status.data) return null
    const listed: ListedFile[] = (status.data.files ?? []).map((file) => ({ path: file.path, from: file.oldPath ?? null, change: file.status }))
    const extra = typed.filter((path) => !listed.some((file) => file.path === path))
    return inTreeOrder([...listed, ...extra.map((path): ListedFile => ({ path, from: null, change: 'modified' }))])
  }, [status.data, typed])
  const file = chosenOf(files, wanted)
  const picture = file !== null && isPicture(file.path)
  const asked = file && !picture ? file.path : NOWHERE
  useFileLive(workdir, asked)
  const snapshot = useQuery(fileQueryOf(workdir, asked))
  const absolute = file && root ? `${root}/${file.path}` : NOWHERE
  const draft = useViewerSource((state) => state.instances[absolute]?.edit.draft)
  const work = snapshot.data?.work ?? null
  return {
    files,
    filesCut: false,
    file,
    before: {
      text: snapshot.data?.head ?? null,
      picture: file && picture ? gitPictureQuery(workdir, 'head', file.from ?? file.path) : null,
      commit: status.data?.head ?? null,
    },
    after: {
      text: useMemo(() => withTyped(work, draft), [work, draft]),
      picture: file && picture ? gitPictureQuery(workdir, GIT_WORKTREE, absolute) : null,
      commit: null,
    },
    ready: picture || snapshot.data !== undefined,
    error: status.error ?? snapshot.error ?? null,
    retry: () => {
      void statusQuery.get(workdir).refetch()
      if (asked) void fileQueryOf(workdir, asked).refetch()
    },
    root,
  }
}

function useVersion(workdir: string, version: string | null, path: string | null) {
  const query = gitFileQuery(workdir, version ?? NOWHERE, path ?? NOWHERE)
  const wanted = version !== null && path !== null
  const snapshot = useQuery(query)
  useEffect(() => {
    if (wanted) void query.ensure()
  }, [query, wanted])
  return { text: snapshot.data ?? null, ready: !wanted || snapshot.data !== undefined, error: snapshot.error, retry: () => wanted && void query.refetch() }
}

export function useCommitSource({ workdir, target, from }: GitChangesPlace, wanted: string | null): CompareSource {
  useGitLive(workdir)
  const query = gitChangesQuery(workdir, { target, ...(from ? { from } : {}) })
  const changes = useQuery(query)
  useEffect(() => void query.ensure(), [query])
  const listed = changes.data?.files
  const files = useMemo(() => (listed ? inTreeOrder(listed) : null), [listed])
  const file = chosenOf(files, wanted)
  const picture = file !== null && isPicture(file.path)
  const base = file && file.change !== 'added' ? (changes.data?.base ?? null) : null
  const tip = file && file.change !== 'deleted' ? (changes.data?.target ?? null) : null
  const oldPath = file?.from ?? file?.path ?? null
  const newPath = file?.path ?? null
  const before = useVersion(workdir, base, picture ? null : oldPath)
  const after = useVersion(workdir, tip, picture ? null : newPath)
  const pictureOf = (version: string | null, path: string | null) => (picture && version && path ? gitPictureQuery(workdir, version, path) : null)
  return {
    files,
    filesCut: changes.data?.truncated === true,
    file,
    before: { text: before.text, picture: pictureOf(base, oldPath), commit: changes.data?.base ?? null },
    after: { text: after.text, picture: pictureOf(tip, newPath), commit: changes.data?.target ?? null },
    ready: before.ready && after.ready,
    error: changes.error ?? before.error ?? after.error ?? null,
    retry: () => {
      void query.refetch()
      before.retry()
      after.retry()
    },
    root: useQuery(gitRefsQuery(workdir)).data?.root ?? null,
  }
}
