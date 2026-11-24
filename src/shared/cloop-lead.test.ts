import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCloopLead } from './cloop-lead'

test("parseCloopLead('cloop arregla el login') returns the idea", () => {
  assert.deepEqual(parseCloopLead('cloop arregla el login'), { idea: 'arregla el login' })
})

test("parseCloopLead('luego cloop') returns null", () => {
  assert.equal(parseCloopLead('luego cloop'), null)
})

test("parseCloopLead('cloop') returns empty", () => {
  assert.deepEqual(parseCloopLead('cloop'), { error: 'empty' })
  assert.deepEqual(parseCloopLead('  cloop   '), { error: 'empty' })
})
