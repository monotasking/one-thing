import { defineExtension } from '@onething/backend-next/extension'

export const speechProbeExtension = defineExtension({
  manifest: {
    id: 'speech-probe',
    name: '演练:要求宿主能力',
    version: '0.0.0',
    description: '试车题 T15:清单 requires 写了 speechOutput,缺省档(profile 里没有)不激活、状态 unmet 带原因;桌面档给了这项能力才激活。不进内置名册,只给测试与成绩表用。',
    requires: ['speechOutput'],
  },
  activate() {
    return { speaks: true }
  },
})
