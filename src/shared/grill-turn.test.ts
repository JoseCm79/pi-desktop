import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseGrillTurn } from './grill-turn'

test('a question with an empty option keeps only the option that has id and label', () => {
  const turn = parseGrillTurn(`nota
{"type":"question","section":"Alcance","question":"Que entra?","context":"v1","options":[
  {"id":"","label":"vacio"},
  {"label":"sin id"},
  {"id":"core","label":"Solo el nucleo","recommended":true}
]}`)
  assert.deepEqual(turn, {
    type: 'question',
    section: 'Alcance',
    question: 'Que entra?',
    context: 'v1',
    options: [{ id: 'core', label: 'Solo el nucleo', recommended: true }],
  })
})

test('type confirm with summary returns confirm', () => {
  const turn = parseGrillTurn('listo {"type":"confirm","summary":"Un chat de grill."}')
  assert.deepEqual(turn, { type: 'confirm', summary: 'Un chat de grill.' })
})

test('prose and a question without options return null', () => {
  assert.equal(parseGrillTurn('solo prosa, sin json'), null)
  assert.equal(
    parseGrillTurn('{"type":"question","question":"Cual?","options":[{"id":"","label":""}]}'),
    null,
  )
  assert.equal(parseGrillTurn('{"type":"question","question":"Cual?","options":[]}'), null)
})

test('the first question or confirm wins', () => {
  const text = '{"noise":1} {"type":"question","question":"A?","options":[{"id":"a","label":"A"}]} {"type":"confirm","summary":"tarde"}'
  assert.equal(parseGrillTurn(text)?.type, 'question')
})
