import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  answerGrillState,
  currentGrillQuestion,
  currentGrillQuestionFromJson,
  filterGrillOptions,
  grillAnswerPrompt,
  grillStatePath,
  grillStatePaths,
  type GrillStateFile,
} from './grill-desk-state'

const cwd = path.join('C:', 'projects', 'myapp')
const content = 'arregla el login'

test('grillStatePath matches pi-grill sessionPaths layout', () => {
  const project = `myapp-${createHash('sha1').update(cwd).digest('hex').slice(0, 8)}`
  const digest = createHash('sha1').update(content).digest('hex')
  const expected = path.join(os.tmpdir(), 'grill', project, `${digest}.json`)
  assert.equal(grillStatePath(cwd, content), expected)
  assert.deepEqual(grillStatePaths(cwd, content), {
    directory: path.join(os.tmpdir(), 'grill', project),
    json: expected,
  })
})

test('currentGrillQuestion keeps only status current and drops empty options', () => {
  const state: GrillStateFile = {
    content,
    cwd,
    questions: [
      {
        id: 'q1',
        section: 'Scope',
        status: 'answered',
        question: 'Old?',
        options: [{ value: 'yes', label: 'Si' }],
      },
      {
        id: 'q2',
        section: 'Auth',
        status: 'current',
        question: 'OAuth?',
        options: [
          { value: 'jwt', label: 'JWT' },
          { value: 'bad', label: '' },
          { value: '', label: 'Empty value' },
          { value: '  ', label: 'Whitespace' },
        ],
      },
    ],
  }
  assert.equal(currentGrillQuestion(state)?.id, 'q2')
  assert.deepEqual(currentGrillQuestion(state)?.options, [{ value: 'jwt', label: 'JWT' }])
  assert.equal(filterGrillOptions([{ value: 'x', label: ' ' }]).length, 0)
})

test('answerGrillState sets userChoice and promotes the next pending question', () => {
  const state: GrillStateFile = {
    content,
    cwd,
    questions: [
      {
        id: 'q1',
        section: 'Scope',
        status: 'current',
        question: 'OAuth?',
        options: [
          { value: 'si', label: 'Si' },
          { value: 'no', label: 'No' },
        ],
      },
      {
        id: 'q2',
        section: 'Auth',
        status: 'pending',
        question: 'MFA?',
        options: [{ value: 'totp', label: 'TOTP' }],
      },
    ],
  }
  const next = answerGrillState(state, 'q1', 'si')
  assert.equal(next.questions[0]!.userChoice, 'Si')
  assert.equal(next.questions[0]!.status, 'answered')
  assert.equal(next.questions[1]!.status, 'current')
  assert.match(grillAnswerPrompt('q1', 'Si'), /^Grill answer/)
})

test('currentGrillQuestionFromJson returns null for invalid or missing current', () => {
  assert.equal(currentGrillQuestionFromJson('not json'), null)
  assert.equal(
    currentGrillQuestionFromJson(
      JSON.stringify({
        content,
        cwd,
        questions: [{ id: 'a', section: 'S', status: 'pending', question: 'Q', options: [] }],
      }),
    ),
    null,
  )
})