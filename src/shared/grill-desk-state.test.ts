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
  asksForGrillPanel,
  applyGrillAnswers,
  grillFormQuestions,
  grillFormShouldShow,
  grillAnswersPrompt,
  newestGrillFile,
  grillIdeaFromPostedText,
  newestGrillContent,
  type GrillStateFile,
} from './grill-desk-state'
import { grillStatePath, grillStatePaths } from './grill-desk-paths'

const cwd = path.join('C:', 'projects', 'myapp')
const content = 'arregla el login'

test('grillIdeaFromPostedText reads the command and the posted interview', () => {
  assert.equal(grillIdeaFromPostedText('/grill arregla el login'), 'arregla el login')
  const posted = [
    'You are running a /grill design interview inside pi.',
    '',
    '- Initial idea: haz un audit',
    'Tareas pegadas en running',
    '- Single source of truth (JSON): C:\\tmp\\grill.json',
  ].join('\n')
  assert.equal(grillIdeaFromPostedText(posted), 'haz un audit\nTareas pegadas en running')
  assert.equal(grillIdeaFromPostedText('cloop arregla el login'), 'arregla el login')
  assert.equal(grillIdeaFromPostedText('hola'), null)
})

test('grillFormShouldShow leaves the chat clear after submit until a new question arrives', () => {
  assert.equal(grillFormShouldShow(['q1', 'q2'], null), true)
  assert.equal(grillFormShouldShow([], null), false)
  assert.equal(grillFormShouldShow(['q1', 'q2'], ['q1', 'q2']), false)
  assert.equal(grillFormShouldShow(['q1', 'q3'], ['q1', 'q2']), true)
})

test('asksForGrillPanel matches a request to show the button', () => {
  assert.equal(asksForGrillPanel('muéstrame el botón'), true)
  assert.equal(asksForGrillPanel('ponme el boton del panel'), true)
  assert.equal(asksForGrillPanel('show the button'), true)
  assert.equal(asksForGrillPanel('muestrame el boton para abrir ese grill'), true)
  assert.equal(asksForGrillPanel('hola'), false)
})

test('newestGrillFile ignores an older open copy of the same interview', () => {
  const content = 'haz un audit'
  const older = {
    mtimeMs: 1,
    raw: JSON.stringify({
      content,
      questions: [{ id: 'audit-mode', status: 'current' }],
    }),
  }
  const newer = {
    mtimeMs: 2,
    raw: JSON.stringify({
      content,
      questions: [{ id: 'audit-mode', status: 'answered', userChoice: 'Reparar' }],
    }),
  }
  const picked = newestGrillFile([older, newer], content)
  assert.equal(picked, newer)
  assert.equal(newestGrillFile([older], 'otra idea'), null)
})

test('newestGrillContent keeps the newest idea', () => {
  assert.equal(
    newestGrillContent([
      { mtimeMs: 1, raw: JSON.stringify({ content: 'vieja' }) },
      { mtimeMs: 2, raw: JSON.stringify({ content: 'nueva' }) },
    ]),
    'nueva',
  )
  assert.equal(newestGrillContent([{ mtimeMs: 1, raw: '{' }]), null)
})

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

test('grillFormQuestions lists every interview question, and applyGrillAnswers writes the open ones in order', () => {
  const state: GrillStateFile = {
    content,
    cwd,
    questions: [
      {
        id: 'q0',
        section: 'Hecha',
        status: 'answered',
        question: 'Ya?',
        userChoice: 'Lista',
        options: [{ value: 'done', label: 'Lista' }],
      },
      {
        id: 'q1',
        section: 'Uno',
        status: 'current',
        question: 'Primera?',
        options: [{ value: 'a', label: 'A' }],
      },
      {
        id: 'gone',
        section: 'Fuera',
        status: 'removed',
        question: 'No',
        options: [{ value: 'x', label: 'X' }],
      },
      {
        id: 'q2',
        section: 'Dos',
        status: 'pending',
        question: 'Segunda?',
        options: [{ value: 'b', label: 'B' }],
      },
    ],
  }
  const form = grillFormQuestions(state)
  assert.deepEqual(
    form.map((question) => question.id),
    ['q0', 'q1', 'q2'],
  )
  assert.equal(form[0]!.selectedValue, 'done')
  assert.equal(form[0]!.status, 'answered')
  const next = applyGrillAnswers(state, [
    { questionId: 'q1', optionValue: 'a' },
    { questionId: 'q2', optionValue: 'b' },
  ])
  assert.equal(next.questions.find((question) => question.id === 'q1')!.status, 'answered')
  assert.equal(next.questions.find((question) => question.id === 'q2')!.userChoice, 'B')
  assert.equal(grillAnswersPrompt([{ questionId: 'q1', label: 'A' }]), 'Grill answers:\n- q1: A')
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