import type { PiResponseEvent } from '../shared/ipc-contracts'
import type { GrillModel } from '../shared/grill-model'
import { parseGrillTurn, type GrillTurn } from '../shared/grill-turn'
import type { PiRpcManager } from './pi-rpc-manager'

export const GRILL_NO_MODEL_ERROR = 'Elige el modelo de grill en ajustes.'
export const GRILL_INVALID_TURN_ERROR = 'La IA de grill no hizo una pregunta.'

const GRILL_RETRY_PROMPT =
  'Responde solo con el JSON válido: una pregunta con opciones o type confirm.'

export interface GrillSessionClient {
  setModel(provider: string, modelId: string): Promise<void>
  prompt(message: string): Promise<string>
}

export function grillSystemPrompt(idea: string): string {
  return [
    'Eres la IA de grill de Pi Desktop.',
    `Entrevista esta idea: ${idea}`,
    'Responde solo con un JSON válido: type question (una sola pregunta con opciones) o type confirm cuando cierre.',
    'Haz una pregunta por turno.',
    'No escribas archivos. No menciones Herdr ni /grill.',
  ].join('\n')
}

export async function openGrill(
  client: GrillSessionClient,
  model: GrillModel,
  idea: string,
): Promise<GrillTurn> {
  await client.setModel(model.provider, model.modelId)
  return promptForTurn(client, grillSystemPrompt(idea))
}

export async function answerGrill(
  client: GrillSessionClient,
  questionId: string,
  optionId: string,
): Promise<GrillTurn> {
  return promptForTurn(
    client,
    `El usuario eligió la opción ${optionId} para la pregunta ${questionId}. Devuelve solo el siguiente JSON: una pregunta o confirm.`,
  )
}

export async function confirmGrill(client: GrillSessionClient): Promise<GrillTurn> {
  return promptForTurn(
    client,
    'El usuario quiere cerrar la entrevista. Devuelve solo un JSON type confirm con summary.',
  )
}

async function promptForTurn(client: GrillSessionClient, message: string): Promise<GrillTurn> {
  let text = await client.prompt(message)
  let turn = parseGrillTurn(text)
  if (turn) return turn
  text = await client.prompt(GRILL_RETRY_PROMPT)
  turn = parseGrillTurn(text)
  if (!turn) throw new Error(GRILL_INVALID_TURN_ERROR)
  return turn
}

export function grillClientFromManager(manager: PiRpcManager): GrillSessionClient {
  return {
    async setModel(provider, modelId) {
      const response = await manager.sendCommand({ type: 'set_model', provider, modelId })
      assertRpcSuccess(response, 'set_model')
    },
    async prompt(message) {
      const response = await manager.sendCommand({ type: 'prompt', message })
      assertRpcSuccess(response, 'prompt')
      return readAssistantAfterPrompt(manager)
    },
  }
}

function assertRpcSuccess(response: PiResponseEvent | null, command: string): void {
  if (!response?.success) {
    throw new Error(response?.error ?? `${command} failed`)
  }
}

const PROMPT_WAIT_MS = 120_000
const PROMPT_POLL_MS = 250

async function readAssistantAfterPrompt(manager: PiRpcManager): Promise<string> {
  const deadline = Date.now() + PROMPT_WAIT_MS
  let streamed = ''
  while (Date.now() < deadline) {
    const live = manager.getStreamingText().content.trim()
    if (live) streamed = live
    const state = await manager.sendCommand({ type: 'get_state' }).catch(() => null)
    const data = state?.data as { streaming?: unknown; agentRunning?: unknown } | undefined
    const busy = data?.streaming === true || data?.agentRunning === true
    const fromMessages = lastAssistantText(
      await manager.sendCommand({ type: 'get_messages' }).catch(() => null),
    )
    const text = streamed || fromMessages
    if (!busy && text) return text
    await delay(PROMPT_POLL_MS)
  }
  if (streamed) return streamed
  const tail = lastAssistantText(await manager.sendCommand({ type: 'get_messages' }).catch(() => null))
  if (tail) return tail
  throw new Error(GRILL_INVALID_TURN_ERROR)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function lastAssistantText(response: PiResponseEvent | null): string {
  const messages = messageArray(response?.data)
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (!message || typeof message !== 'object') continue
    const record = message as { role?: unknown; content?: unknown; text?: unknown }
    if (record.role !== 'assistant') continue
    const text = contentText(record.content ?? record.text).trim()
    if (text) return text
  }
  return ''
}

function messageArray(data: unknown): unknown[] {
  if (!data || typeof data !== 'object') return []
  const record = data as { messages?: unknown }
  return Array.isArray(record.messages) ? record.messages : []
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      if (typeof part === 'string') return part
      if (!part || typeof part !== 'object') return ''
      const block = part as { type?: unknown; text?: unknown }
      return block.type === 'text' && typeof block.text === 'string' ? block.text : ''
    })
    .join('')
}
