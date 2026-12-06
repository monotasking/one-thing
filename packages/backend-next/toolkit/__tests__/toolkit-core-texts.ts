import { defaultTextsRoot, loadTexts, nodeFileAccess, type ExtensionTexts } from '@onething/backend-next/extension'
import { noopLogger } from '@onething/backend-next/logging'
import { TOOLKIT_TEXT_FILES } from '../toolkit.js'

export const coreTexts = (): Promise<ExtensionTexts> => loadTexts({
  dir: defaultTextsRoot(), names: TOOLKIT_TEXT_FILES, files: { ...nodeFileAccess, watch: () => () => undefined }, log: noopLogger, onChanged: () => undefined,
})
