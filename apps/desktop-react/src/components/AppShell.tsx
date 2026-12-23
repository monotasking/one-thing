import { useEffect, useLayoutEffect } from 'react'
import { startStage, useStageStore } from '../stage/store'
import { startSessionProjection } from '../content/session-projection'
import { currentSessionOf, sessionRefIdOf } from '../content/session-ref'
import { StageFocusFollow } from '../stage/focus-follow'
import { useViewportReclamp } from '../stage/viewport-reclamp'
import { useKeymapCommandRunner } from '../keymap/dispatch'
import { FocusScope } from '../focus/FocusScope'
import { useFocusDispatch } from '../focus/dispatch'
import { startKeymapDownlink } from '../content/native-view/keymap-downlink'
import { startWindowFocusDownlink } from '../content/native-view/window-focus-downlink'
import { focusTree } from '../focus/registry'
import { runAfterCommit } from '../focus/after-commit'
import { TopBar } from './TopBar'
import { AppSidebar } from './AppSidebar'
import { AppStrip } from './AppStrip'
import { EntryMenuHost } from './entries/EntryMenu'
import { StageOverlay } from './StageOverlay'
import { FullLayer } from './FullLayer'
import { EdgeShelf } from './EdgeShelf'
import { SnapHint } from './SnapHint'
import { FloatLayer } from './FloatWindow'
import { DragLayer, DropOverlay } from '../ui/drag'
import { ToastHost } from '../ui/Toast'
import { ConfirmHost } from '../ui/Dialog'
import { WorkspacePalette } from '../workspace/components/WorkspacePalette'
import { OpenDirDialog } from '../content/files/OpenDirDialog'
import { AcpImportDialog } from '../content/acp-import/AcpImportDialog'
import { CenterRegion } from '../workbench/CenterRegion'
import { useWorkbenchStore } from '../workbench/store'
import { useHostFullScreen } from './useHostFullScreen'
import { useHostTrafficLights } from './useHostTrafficLights'
import { ViewerCloseHost } from '../content/viewer/close-hub'
import { useT } from '../i18n'
import { summonStageItem } from '../stage/entries'
import { NOTIFICATIONS_ITEM_ID } from '../stage/items'
import s from './AppShell.module.css'

export function AppShell() {
  const t = useT()

  useLayoutEffect(() => startStage(), [])

  useLayoutEffect(() => startSessionProjection(), [])
  const sidebarCollapsed = useStageStore((st) => st.sidebar.collapsed)
  const hostFullScreen = useHostFullScreen()
  const trafficLights = useHostTrafficLights()
  useFocusDispatch({ runCommand: useKeymapCommandRunner() })

  useEffect(() => startKeymapDownlink(), [])
  useEffect(() => startWindowFocusDownlink(), [])

  useViewportReclamp()

  useEffect(() => {
    const send = () => {
      const chatOwner = focusLeafSessionOwner()
      const landed =
        focusTree.activateScope('composer', { reason: 'restore' })
        || focusTree.activateScope('chat', { reason: 'restore', owner: chatOwner })
        || focusTree.activateScope('root', { reason: 'restore' })
      if (!landed) focusTree.recoverOrphanFocus()
      return landed
    }
    send()
    if (focusTree.current()?.scope !== 'composer') runAfterCommit(send)
  }, [])

  const escapeTopmost = useStageStore((st) => st.escapeTopmost)

  return (
    <FocusScope scope="root" onEscape={escapeTopmost}>
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          className={s.shell}
          data-host-fullscreen={hostFullScreen ? 'true' : undefined}
          data-host-traffic={trafficLights ? undefined : 'none'}
          data-sidebar={sidebarCollapsed ? 'collapsed' : 'open'}
        >
          <StageFocusFollow />
          <div className={s.frame}>
            <AppSidebar />
            <div className={s.column}>
              <TopBar />
              <div className={s.area}>
                <AppStrip />
                <div className={s.stack} data-drop-area="">
                  <EdgeShelf side="left" />
                  <main className={s.center}>
                    <h1 className="visually-hidden">{t('a11y.appTitle')}</h1>
                    <CenterRegion />
                  </main>
                  <EdgeShelf side="right" />
                  <EdgeShelf side="bottom" />
                </div>
              </div>
            </div>
          </div>

          <FullLayer />

          <FloatLayer />

          <SnapHint />

          <DropOverlay />
          <DragLayer />

          <StageOverlay />

          <EntryMenuHost />

          <WorkspacePalette />

          <OpenDirDialog />

          <AcpImportDialog />

          <ConfirmHost />

          <ViewerCloseHost />

          <ToastHost
            closeLabel={t('common.close')}
            moreText={(count) => t('notify.more', { count })}
            onMore={() => summonStageItem(NOTIFICATIONS_ITEM_ID, 'reveal')}
          />
        </div>
      )}
    </FocusScope>
  )
}

function focusLeafSessionOwner(): string {
  const { regions, focusLeafId } = useWorkbenchStore.getState()
  return sessionRefIdOf(currentSessionOf(regions, focusLeafId))
}
