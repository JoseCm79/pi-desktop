import { posix as pathPosix } from 'node:path'

export const GRILL_ARTIFACTS_MISSING_ERROR = 'El cierre de grill no trajo el plan y el verificador.'

export type GrillVerifierJson = {
  schema_version: 1
  commands: string[]
}

export function grillArtifactsConfirmPrompt(): string {
  return [
    'El usuario confirmó la entrevista grill.',
    'Responde solo con dos bloques fenced, en este orden:',
    '1) ```yaml``` con schema_version: 1, feature.id en kebab-case y el plan acordado.',
    '2) ```json``` con {"schema_version":1,"commands":["comando de verificación"]} y al menos un comando no vacío.',
    'No ejecutes cloop start ni cloop approve. No escribas archivos.',
  ].join('\n')
}

export function splitGrillArtifacts(text: string): { yaml: string; verifier: GrillVerifierJson } {
  const yaml = firstFencedBlock(text, 'yaml')
  const jsonText = firstFencedBlock(text, 'json')
  if (!yaml || !jsonText) throw new Error(GRILL_ARTIFACTS_MISSING_ERROR)
  const verifier = parseVerifierJson(jsonText)
  return { yaml, verifier }
}

export function grillArtifactPaths(
  root: string,
  day: string,
  featureId: string,
): { specPath: string; verifierPath: string } {
  const base = pathPosix.join(normalizeRoot(root), 'docs', 'superpowers', 'specs')
  const stem = `${day}-${featureId}`
  return {
    specPath: pathPosix.join(base, `${stem}.yaml`),
    verifierPath: pathPosix.join(base, `${stem}-verifier.json`),
  }
}

/** Read `feature.id` from the grill spec YAML body. */
export function featureIdFromGrillYaml(yaml: string): string {
  const lines = yaml.split(/\r?\n/)
  let inFeature = false
  for (const line of lines) {
    if (/^\s*feature:\s*$/.test(line)) {
      inFeature = true
      continue
    }
    if (inFeature && /^\s*id:\s*/.test(line)) {
      const raw = line.replace(/^\s*id:\s*/, '').trim()
      const id = raw.replace(/^['"]|['"]$/g, '').trim()
      if (id) return id
    }
    if (inFeature && /^\S/.test(line)) {
      inFeature = false
    }
  }
  throw new Error(GRILL_ARTIFACTS_MISSING_ERROR)
}

function firstFencedBlock(text: string, language: string): string | null {
  const pattern = new RegExp(`\`\`\`${language}\\s*\\r?\\n([\\s\\S]*?)\\r?\\n\`\`\``, 'i')
  const match = text.match(pattern)
  return match ? match[1].trimEnd() : null
}

function parseVerifierJson(jsonText: string): GrillVerifierJson {
  let parsed: unknown
  try {
    parsed = JSON.parse(jsonText)
  } catch {
    throw new Error(GRILL_ARTIFACTS_MISSING_ERROR)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(GRILL_ARTIFACTS_MISSING_ERROR)
  }
  const record = parsed as { schema_version?: unknown; commands?: unknown }
  if (record.schema_version !== 1) throw new Error(GRILL_ARTIFACTS_MISSING_ERROR)
  if (!Array.isArray(record.commands)) throw new Error(GRILL_ARTIFACTS_MISSING_ERROR)
  const commands = record.commands
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  if (commands.length === 0) throw new Error(GRILL_ARTIFACTS_MISSING_ERROR)
  return { schema_version: 1, commands }
}

function normalizeRoot(root: string): string {
  return root.replace(/\\/g, '/').replace(/\/+$/, '')
}