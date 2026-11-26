import { outgoingFromCloop } from './cloop-lead'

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
  status: GrillQuestionStatus
  question: string
  context?: string
  options: GrillDeskOption[]
  recommended?: string
  recommendationReason?: string
  /** Option value already stored for an answered row. */
  selectedValue?: string
}

export interface GrillPinnedQuestion {
  question: string
  context?: string
  options: GrillDeskOption[]
  recommended?: string
  recommendationReason?: string
  section?: string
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
  pinned?: GrillPinnedQuestion
}

export interface GrillStateFile {
  schemaVersion?: number
  content: string
  cwd: string
  questions: GrillStateQuestion[]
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
    status: 'current',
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

export interface GrillDeskForm {
  content: string
  questions: GrillDeskQuestion[]
}

function selectedOptionValue(row: GrillStateQuestion): string | undefined {
  if (!row.userChoice) return undefined
  const match = row.options.find((option) => option.label === row.userChoice || option.value === row.userChoice)
  return match?.value
}

function toDeskQuestion(row: GrillStateQuestion): GrillDeskQuestion | null {
  const options = filterGrillOptions(row.options)
  if (options.length === 0) return null
  return {
    id: row.id,
    section: row.section,
    status: row.status,
    question: row.question,
    context: row.context,
    options,
    recommended: row.recommended,
    recommendationReason: row.recommendationReason,
    selectedValue: selectedOptionValue(row),
  }
}

/** Every question still on the interview, in file order. Removed and deprecated rows stay out. */
export function grillFormQuestions(state: GrillStateFile): GrillDeskQuestion[] {
  return state.questions.flatMap((row) => {
    if (row.status === 'removed' || row.status === 'deprecated') return []
    const question = toDeskQuestion(row)
    return question ? [question] : []
  })
}

/** Hide a submitted or dismissed batch. A question id that was not dismissed shows the form again. */
export function grillFormShouldShow(openQuestionIds: string[], dismissedQuestionIds: string[] | null): boolean {
  if (openQuestionIds.length === 0) return false
  if (dismissedQuestionIds == null) return true
  const hidden = new Set(dismissedQuestionIds)
  return openQuestionIds.some((id) => !hidden.has(id))
}

export function grillFormFromJson(raw: string): GrillDeskForm | null {
  try {
    const state = parseGrillStateFile(JSON.parse(raw))
    if (!state) return null
    const questions = grillFormQuestions(state)
    if (questions.length === 0) return null
    return { content: state.content, questions }
  } catch {
    return null
  }
}

/** Applies answers in form order. Each row must be current when its turn arrives. */
export function applyGrillAnswers(
  state: GrillStateFile,
  answers: { questionId: string; optionValue: string }[],
): GrillStateFile {
  let next = state
  for (const answer of answers) {
    next = answerGrillState(next, answer.questionId, answer.optionValue)
  }
  return next
}

export function grillAnswersPrompt(lines: { questionId: string; label: string }[]): string {
  return ['Grill answers:', ...lines.map((line) => `- ${line.questionId}: ${line.label}`)].join('\n')
}

export function grillPinned(question: GrillStateQuestion): GrillPinnedQuestion {
  return {
    question: question.question,
    context: question.context,
    options: question.options.map((option) => ({ ...option })),
    recommended: question.recommended,
    recommendationReason: question.recommendationReason,
    section: question.section,
  }
}

/** Marks the current question answered and promotes the next pending row to current. */
export function answerGrillState(state: GrillStateFile, questionId: string, optionValue: string): GrillStateFile {
  const next: GrillStateFile = structuredClone(state)
  const question = next.questions.find((row) => row.id === questionId)
  if (!question || question.status !== 'current') {
    throw new Error(`question is not current: ${questionId}`)
  }
  const option = question.options.find((row) => row.value === optionValue)
  if (!option || !option.label.trim()) {
    throw new Error(`option not found: ${optionValue}`)
  }
  question.pinned = grillPinned(question)
  question.userChoice = option.label
  question.status = 'answered'
  const pending = next.questions.find((row) => row.status === 'pending')
  if (pending) pending.status = 'current'
  return next
}

export function grillAnswerPrompt(questionId: string, optionLabel: string): string {
  return `Grill answer ${questionId}: ${optionLabel}`
}

/** Idea text after a `/grill ` command on the same session. */
export function parseGrillContentFromOutgoing(outgoing: string): string | null {
  const match = /^\/grill\s+(.+)$/s.exec(outgoing.trim())
  return match ? match[1]!.trim() : null
}

/**
 * Idea stored for the answer panel. Accepts the sent `/grill` command or the
 * interview prompt Pi posts after the session is created.
 */
export function grillIdeaFromPostedText(text: string): string | null {
  const fromCommand = parseGrillContentFromOutgoing(text)
  if (fromCommand) return fromCommand
  const rewritten = outgoingFromCloop(text)
  if (rewritten.action === 'send') {
    const idea = parseGrillContentFromOutgoing(rewritten.text)
    if (idea) return idea
  }
  const match = /(?:^|\n)- Initial idea: ([\s\S]*?)(?=\r?\n- Single source of truth\b)/.exec(text)
  const idea = match?.[1]?.trim()
  return idea || null
}

/** Pi Desktop RPC notice after grill_ask publishes questions. */
export function isGrillPublishNotice(text: string): boolean {
  return /Published \d+ question/.test(text)
}

function foldGrillAsk(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** The user asked the chat to show the grill answer button. */
export function asksForGrillPanel(text: string): boolean {
  const folded = foldGrillAsk(text)
  const ask = '(muestra|muestrame|muestren|muestres|mostrar|pon|ponme|abre|abrir|ensena|ensenam|ensename)'
  return (
    new RegExp(`\\b${ask}\\b[\\s\\S]{0,80}\\b(boton|panel|grill)\\b`).test(folded) ||
    /\bshow\b[\s\S]{0,40}\b(button|panel|grill)\b/.test(folded)
  )
}

export function grillFileContent(raw: string): string | null {
  try {
    const parsed = JSON.parse(raw) as { content?: unknown }
    return typeof parsed.content === 'string' ? parsed.content : null
  } catch {
    return null
  }
}

/** Newest copy of one interview. An older folder must not reopen a finished grill. */
export function newestGrillFile<T extends { mtimeMs: number; raw: string }>(
  files: T[],
  content: string,
): T | null {
  let best: T | null = null
  for (const file of files) {
    if (grillFileContent(file.raw) !== content) continue
    if (!best || file.mtimeMs >= best.mtimeMs) best = file
  }
  return best
}

/** Newest grill file that still has an idea. */
export function newestGrillContent(files: { mtimeMs: number; raw: string }[]): string | null {
  const ranked = [...files].sort((left, right) => right.mtimeMs - left.mtimeMs)
  for (const file of ranked) {
    try {
      const parsed = JSON.parse(file.raw) as { content?: unknown }
      if (typeof parsed.content === 'string' && parsed.content.trim()) return parsed.content
    } catch {
      continue
    }
  }
  return null
}