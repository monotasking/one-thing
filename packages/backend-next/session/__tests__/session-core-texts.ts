import { defaultTextsRoot, loadTexts, nodeFileAccess, type ExtensionTexts } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { SESSION_TEXT_FILES } from '../session.js'

export const sessionCoreTexts = (): Promise<ExtensionTexts> => loadTexts({
  dir: defaultTextsRoot(), names: SESSION_TEXT_FILES, files: { ...nodeFileAccess, watch: () => () => undefined }, log: noopLogger, onChanged: () => undefined,
})
