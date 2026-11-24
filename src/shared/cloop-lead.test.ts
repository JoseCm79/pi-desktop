import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EMPTY_CLOOP_MESSAGE, grillCommand, outgoingFromCloop, parseCloopLead } from './cloop-lead'

test("parseCloopLead('cloop arregla el login') returns the idea", () => {
  assert.deepEqual(parseCloopLead('cloop arregla el login'), { idea: 'arregla el login' })
  assert.equal(grillCommand('arregla el login'), '/grill arregla el login')
})

test("parseCloopLead('luego cloop') returns null", () => {
  assert.equal(parseCloopLead('luego cloop'), null)
})

test("parseCloopLead('cloop') returns empty", () => {
  assert.deepEqual(parseCloopLead('cloop'), { error: 'empty' })
  assert.deepEqual(parseCloopLead('  cloop   '), { error: 'empty' })
  assert.equal(EMPTY_CLOOP_MESSAGE, 'Escribe la idea despues de cloop.')
})

test('outgoingFromCloop sends /grill, ignores a later cloop, and notices an empty one', () => {
  assert.deepEqual(outgoingFromCloop('cloop arregla el login'), {
    action: 'send',
    text: '/grill arregla el login',
  })
  assert.deepEqual(outgoingFromCloop('luego cloop'), { action: 'keep' })
  assert.deepEqual(outgoingFromCloop('cloop'), { action: 'notice', text: EMPTY_CLOOP_MESSAGE })
  assert.deepEqual(outgoingFromCloop(`cloop ${EMPTY_CLOOP_MESSAGE}`), {
    action: 'send',
    text: `/grill ${EMPTY_CLOOP_MESSAGE}`,
  })
})

test('cloop must be its own word, and the idea keeps internal spacing trimmed', () => {
  assert.equal(parseCloopLead('cloops the login'), null)
  assert.deepEqual(parseCloopLead('cloop\tarregla el login'), { idea: 'arregla el login' })
})
