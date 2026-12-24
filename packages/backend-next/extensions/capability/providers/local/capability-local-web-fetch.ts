import type { CapabilityPorts, CapabilityProvider } from '../../capability-types.js'
import type { WebFetchProvider } from '../../capability-web-fetch.js'
import { pageContent } from './capability-local-content.js'
import { requestPage } from './capability-local-request.js'

export function createLocalWebFetchProvider(): CapabilityProvider<WebFetchProvider> {
  return {
    capabilityId: 'web_fetch',
    providerId: 'local',
    priority: 100,
    credential: null,
    create(_spaceId: string, ports: CapabilityPorts): WebFetchProvider {
      return { fetchPage: async ({ url, signal }) => pageContent(await requestPage(ports.publicFetch, url, signal)) }
    },
  }
}
