import { z } from 'zod'
import type { ExtensionManifest } from '@onething/contract/extension-manifest'
import type { ManifestOnWire } from '@onething/contract/extension-protocol'

type JsonSchema = Parameters<typeof z.fromJSONSchema>[0]

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export function manifestFrom({ settings, ...manifest }: ManifestOnWire): ExtensionManifest {
  return settings === undefined ? manifest : { ...manifest, settings: { version: settings.version, schema: settingsSchemaFrom(settings.schema) } }
}

function settingsSchemaFrom({ properties }: Record<string, unknown>): z.ZodType {
  if (!isObject(properties)) throw new Error('清单里的 settings.schema 要是 z.object({ … })')
  return z.looseObject(Object.fromEntries(Object.entries(properties).map(([key, property]) => [key, fieldFrom(isObject(property) ? property : {})])))
}

function fieldFrom({ default: initial, title, description, ...shape }: Record<string, unknown>): z.ZodType {
  const checked = z.fromJSONSchema(shape as JsonSchema)
  return (initial === undefined ? checked.optional() : checked.default(initial)).meta({
    ...(typeof title === 'string' ? { title } : {}),
    ...(typeof description === 'string' ? { description } : {}),
  })
}
