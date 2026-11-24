import { test } from 'node:test'
import assert from 'node:assert/strict'
import { messageLines, phoneSessionCards, pickLanHost, tokenMatches } from './phone-companion-view'
import type { SessionRuntimeInfo, Workspace } from '../shared/ipc-contracts'

const runtime = {
  runtimeId: 'run-1',
  workspaceId: 'ws-1',
  sessionPath: null,
  sessionId: null,
  activity: 'working',
  active: true,
  status: 'running',
  pid: 1,
  error: null,
} satisfies SessionRuntimeInfo

test('pickLanHost skips the Hyper-V switch and uses Wi-Fi', () => {
  assert.equal(
    pickLanHost([
      { name: 'vEthernet (Default Switch)', address: '172.24.0.1' },
      { name: 'Wi-Fi', address: '192.168.100.61' },
      { name: 'Ethernet', address: '169.254.145.160' },
    ]),
    '192.168.100.61',
  )
})

test('tokenMatches rejects a different length and accepts the same token', () => {
  assert.equal(tokenMatches('abcdef', 'abc'), false)
  assert.equal(tokenMatches('abcdef', 'abcdef'), true)
  assert.equal(tokenMatches('abcdef', null), false)
})

test('phoneSessionCards names the workspace and hides a closed runtime', () => {
  const workspace = { id: 'ws-1', name: 'Vantastat', path: 'C:\\secret', createdAt: 0, lastActiveAt: 0, color: '#000' } satisfies Workspace
  const cards = phoneSessionCards([{ ...runtime, closed: true }, runtime], [workspace])
  assert.deepEqual(cards.map((card) => [card.project, card.canControl]), [['Vantastat', true]])
})

test('messageLines reads the reply inside the Pi response', () => {
  const lines = messageLines({
    success: true,
    data: {
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hola' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'listo' }] },
        { role: 'toolResult', content: [{ type: 'text', text: 'hidden' }] },
      ],
    },
  })
  assert.deepEqual(lines, [
    { role: 'user', text: 'hola' },
    { role: 'assistant', text: 'listo' },
  ])
})

test('messageLines keeps the last short texts', () => {
  const lines = messageLines({
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'hola' }] },
      { role: 'assistant', content: 'listo' },
    ],
  })
  assert.deepEqual(lines, [
    { role: 'user', text: 'hola' },
    { role: 'assistant', text: 'listo' },
  ])
})
