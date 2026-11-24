import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCloopStatus, parseHerdrTabs, poseForStatus } from './orchestrator-figures'

const STATUS = `# STATE · demo

Actualizado: 2026-11-23 17:10 (hora de Costa Rica)
Fase: impl
Entradas en HUMAN.md: 1

| Tarea | Dificultad | Score | Paso | Estado | Agente |
|---|---|---|---|---|---|
| traces | medio | 5 | implement | running | worker-b |
| tests | medio | 4 | implement | queued | worker-c |
| review | dificil | 8 | review | blocked | review |
`

test('poseForStatus maps cloop and herdr words', () => {
  assert.equal(poseForStatus('running'), 'work')
  assert.equal(poseForStatus('done'), 'done')
  assert.equal(poseForStatus('idle'), 'wait')
  assert.equal(poseForStatus('blocked'), 'block')
  assert.equal(poseForStatus('failed'), 'block')
})

test('parseCloopStatus reads the STATE table', () => {
  const parsed = parseCloopStatus(STATUS)
  assert.equal(parsed.phase, 'impl')
  assert.deepEqual(parsed.tasks.map((task) => [task.id, task.pose, task.agent]), [
    ['traces', 'work', 'worker-b'],
    ['tests', 'wait', 'worker-c'],
    ['review', 'block', 'review'],
  ])
})

test('parseHerdrTabs reads the tab list JSON and keeps cloop tabs', () => {
  const text = JSON.stringify({
    id: 'cli:tab:list',
    result: {
      tabs: [
        { label: '1', agent_status: 'idle', tab_id: 'w2:t1', focused: true },
        { label: 'cloop·worker-b', agent_status: 'idle', tab_id: 'w2:t7', focused: false },
        { label: 'cloop·review', agent_status: 'done', tab_id: 'w2:t9', focused: false },
      ],
    },
  })
  assert.deepEqual(parseHerdrTabs(text).map((tab) => [tab.label, tab.pose]), [
    ['worker-b', 'wait'],
    ['review', 'done'],
  ])
})
