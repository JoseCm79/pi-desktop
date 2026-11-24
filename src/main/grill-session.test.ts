import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GRILL_INVALID_TURN_ERROR,
  GRILL_NO_MODEL_ERROR,
  openGrill,
} from './grill-session'

test('openGrill sets only the grill model and asks once', async () => {
  const calls: string[] = []
  const turn = await openGrill(
    {
      setModel: async (provider, modelId) => {
        calls.push(`model ${provider}/${modelId}`)
      },
      prompt: async (message) => {
        calls.push(message)
        return '{"type":"question","id":"repo","section":"Repo","question":"¿Dónde?","context":"","options":[{"id":"A","label":"Nuevo","description":"","recommended":true}]}'
      },
    },
    { provider: 'cursor', modelId: 'composer-2.5-fast' },
    'juntar los dos repos',
  )
  assert.deepEqual(calls[0], 'model cursor/composer-2.5-fast')
  assert.match(calls[1], /una pregunta/)
  assert.match(calls[1], /juntar los dos repos/)
  assert.equal(turn?.type, 'question')
})

test('openGrill rejects prose after a correction prompt', async () => {
  let prompts = 0
  await assert.rejects(
  () =>
    openGrill(
      {
        setModel: async () => {},
        prompt: async () => {
          prompts++
          return 'solo prosa'
        },
      },
      { provider: 'cursor', modelId: 'composer-2.5-fast' },
      'idea',
    ),
    (error: unknown) => error instanceof Error && error.message === GRILL_INVALID_TURN_ERROR,
  )
  assert.equal(prompts, 2)
})

test('exported grill errors stay stable', () => {
  assert.equal(GRILL_NO_MODEL_ERROR, 'Elige el modelo de grill en ajustes.')
  assert.equal(GRILL_INVALID_TURN_ERROR, 'La IA de grill no hizo una pregunta.')
})