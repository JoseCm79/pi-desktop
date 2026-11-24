/** A leading `cloop` command: an idea to grill, or a bare command with nothing after it. */
export type CloopLead = { idea: string } | { error: 'empty' }

/** Shown when the user sends `cloop` with no idea. The prompt is not sent. */
export const EMPTY_CLOOP_MESSAGE = 'Escribe la idea despues de cloop.'

/** The same-session prompt for a cloop idea. */
export function grillCommand(idea: string): string {
  return `/grill ${idea}`
}

/** Send the grill command, show the empty notice, or leave the message alone. */
export type CloopOutgoing =
  | { action: 'send'; text: string }
  | { action: 'notice'; text: string }
  | { action: 'keep' }

/**
 * A leading cloop idea is sent as `/grill <idea>` on the current session.
 * A bare cloop is a notice and is not sent. Anything else is kept as typed.
 */
export function outgoingFromCloop(text: string): CloopOutgoing {
  const lead = parseCloopLead(text)
  if (!lead) return { action: 'keep' }
  if ('error' in lead) return { action: 'notice', text: EMPTY_CLOOP_MESSAGE }
  return { action: 'send', text: grillCommand(lead.idea) }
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
