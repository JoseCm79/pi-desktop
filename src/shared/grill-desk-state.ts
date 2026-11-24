import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'

export type GrillQuestionStatus =
  | 'pending'
  | 'current'
  | 'answered'
  | 'skipped'
  | 'removed'
  | 'deprecated'

export interface GrillDeskOption {
  value: string
  label: string
  description?: string
  recommended?: boolean
  recommendationReason?: string
  requiresText?: boolean
}

export interface GrillDeskQuestion {
  id: string
  section: string
  question: string
  context?: string
  options: GrillDeskOption[]
  recommended?: string
  recommendationReason?: string
}

export interface GrillStateQuestion {
  id: string
  section: string
  status: GrillQuestionStatus
  question: string
  context?: string
  options: GrillDeskOption[]
  recommended?: string
  recommendationReason?: string
  userChoice?: string
  reason?: string
  statusNote?: string
}

export interface GrillStateFile {
  schemaVersion?: number
  content: string
  cwd: string
  questions: GrillStateQuestion[]
}

/** Same layout as pi-grill `sessionPaths` (directory + json path). */
export function grillStatePath(cwd: string, content: string): string {
  const paths = grillStatePaths(cwd, content)
  return paths.json
}

export function grillStatePaths(cwd: string, content: string): { directory: string; json: string } {
  const project = `${path.basename(cwd) || 'root'}-${createHash('sha1').update(cwd).digest('hex').slice(0, 8)}`
  const directory = path.join(os.tmpdir(), 'grill', project)
  const digest = createHash('sha1').update(content).digest('hex')
  return {
    directory,
    json: path.join(directory, `${digest}.json`),
  }
}

export function parseGrillStateFile(raw: unknown): GrillStateFile | null {
  if (!raw || typeof raw !== 'object') return null
  const state = raw as GrillStateFile
  if (typeof state.content !== 'string' || typeof state.cwd !== 'string') return null
  if (!Array.isArray(state.questions)) return null
  return state
}

export function filterGrillOptions(options: GrillDeskOption[]): GrillDeskOption[] {
  return options.filter((option) => option.value.trim() && option.label.trim())
}

/** Returns the single `status: current` question; ignores answered/pending rows. */
export function currentGrillQuestion(state: GrillStateFile): GrillDeskQuestion | null {
  const row = state.questions.find((question) => question.status === 'current')
  if (!row) return null
  return {
    id: row.id,
    section: row.section,
    question: row.question,
    context: row.context,
    options: filterGrillOptions(row.options),
    recommended: row.recommended,
    recommendationReason: row.recommendationReason,
  }
}

export function currentGrillQuestionFromJson(raw: string): GrillDeskQuestion | null {
  try {
    const state = parseGrillStateFile(JSON.parse(raw))
    if (!state) return null
    return currentGrillQuestion(state)
  } catch {
    return null
  }
}