export type GrillModel = {
  provider: string
  modelId: string
}

export type GrillModelSettingsSlice = {
  grillModel?: unknown
}

/** Parse the saved grill model pair; missing or blank fields become null. */
export function grillModelFromSettings(settings: GrillModelSettingsSlice): GrillModel | null {
  const raw = settings.grillModel
  if (!raw || typeof raw !== 'object') return null
  const provider = (raw as { provider?: unknown }).provider
  const modelId = (raw as { modelId?: unknown }).modelId
  if (typeof provider !== 'string' || !provider.trim()) return null
  if (typeof modelId !== 'string' || !modelId.trim()) return null
  return { provider: provider.trim(), modelId: modelId.trim() }
}