/** A leading `cloop` command: an idea to grill, or a bare command with nothing after it. */
export type CloopLead = { idea: string } | { error: 'empty' }

/** Shown when the user sends `cloop` with no idea. The prompt is not sent. */
export const EMPTY_CLOOP_MESSAGE = 'Escribe la idea despues de cloop.'

/** The same-session prompt for a cloop idea. */
export function grillCommand(idea: string): string {
  return `/grill ${idea}`
}

/**
 * Text to send on the current session, the empty-cloop notice, or null when
 * the message is not a leading cloop command.
 */
export function outgoingFromCloop(text: string): string | null {
  const lead = parseCloopLead(text)
  if (!lead) return null
  if ('error' in lead) return EMPTY_CLOOP_MESSAGE
  return grillCommand(lead.idea)
}

/**
 * `cloop` only counts at the start of the text.
 * `cloop arregla el login` is an idea. `cloop` alone is empty. `luego cloop` is not a command.
 * Callers send `grillCommand(idea)` on the current session and show `EMPTY_CLOOP_MESSAGE` without sending when the idea is missing.
 */
export function parseCloopLead(text: string): CloopLead | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('cloop')) return null
  const rest = trimmed.slice('cloop'.length)
  if (rest.length > 0 && !/^\s/.test(rest)) return null
  const idea = rest.trim()
  if (!idea) return { error: 'empty' }
  return { idea }
}
