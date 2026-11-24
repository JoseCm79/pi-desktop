export interface GrillOption {
  id: string
  label: string
  recommended?: boolean
}

export interface GrillQuestion {
  type: 'question'
  section?: string
  question: string
  context?: string
  options: GrillOption[]
}

export interface GrillConfirm {
  type: 'confirm'
  summary: string
}

export type GrillTurn = GrillQuestion | GrillConfirm

/**
 * First `question` or `confirm` JSON object in `text`.
 * Prose, a question with no usable options, and a confirm without a summary are null.
 * A blank option is dropped; the question stays when another option has id and label.
 */
export function parseGrillTurn(text: string): GrillTurn | null {
  for (const value of jsonObjects(text)) {
    if (!isRecord(value)) continue
    if (value.type === 'question') return questionFrom(value)
    if (value.type === 'confirm') return confirmFrom(value)
  }
  return null
}

function questionFrom(value: Record<string, unknown>): GrillQuestion | null {
  const question = nonEmpty(value.question)
  if (!question || !Array.isArray(value.options)) return null
  const options = value.options.flatMap((option) => {
    const parsed = optionFrom(option)
    return parsed ? [parsed] : []
  })
  if (options.length === 0) return null
  const turn: GrillQuestion = { type: 'question', question, options }
  const section = nonEmpty(value.section)
  const context = nonEmpty(value.context)
  if (section) turn.section = section
  if (context) turn.context = context
  return turn
}

function optionFrom(value: unknown): GrillOption | null {
  if (!isRecord(value)) return null
  const id = nonEmpty(value.id)
  const label = nonEmpty(value.label)
  if (!id || !label) return null
  const option: GrillOption = { id, label }
  if (value.recommended === true) option.recommended = true
  return option
}

function confirmFrom(value: Record<string, unknown>): GrillConfirm | null {
  const summary = nonEmpty(value.summary)
  if (!summary) return null
  return { type: 'confirm', summary }
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Top-level `{...}` values, in order, skipping objects nested inside them. */
function jsonObjects(text: string): unknown[] {
  const found: unknown[] = []
  let start = -1
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{') {
      if (depth === 0) start = i
      depth++
      continue
    }
    if (char === '}' && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        try {
          found.push(JSON.parse(text.slice(start, i + 1)))
        } catch {
          // Prose that happens to contain braces is not a turn.
        }
        start = -1
      }
    }
  }
  return found
}
