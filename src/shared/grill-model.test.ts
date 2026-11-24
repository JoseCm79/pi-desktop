import { test } from 'node:test'
import assert from 'node:assert/strict'
import { grillModelFromSettings } from './grill-model'

test('grillModelFromSettings keeps a provider and a model id', () => {
  assert.deepEqual(
    grillModelFromSettings({ grillModel: { provider: 'cursor', modelId: 'composer-2.5-fast' } }),
    { provider: 'cursor', modelId: 'composer-2.5-fast' },
  )
  assert.deepEqual(
    grillModelFromSettings({ grillModel: { provider: ' cursor ', modelId: ' composer-2.5-fast ' } }),
    { provider: 'cursor', modelId: 'composer-2.5-fast' },
  )
})

test('grillModelFromSettings returns null when the pair is missing or blank', () => {
  assert.equal(grillModelFromSettings({}), null)
  assert.equal(grillModelFromSettings({ grillModel: null }), null)
  assert.equal(grillModelFromSettings({ grillModel: 'cursor' }), null)
  assert.equal(grillModelFromSettings({ grillModel: { provider: '', modelId: 'x' } }), null)
  assert.equal(grillModelFromSettings({ grillModel: { provider: '   ', modelId: 'x' } }), null)
  assert.equal(grillModelFromSettings({ grillModel: { provider: 'cursor', modelId: '' } }), null)
  assert.equal(grillModelFromSettings({ grillModel: { provider: 'cursor', modelId: '  ' } }), null)
  assert.equal(grillModelFromSettings({ grillModel: { provider: 'cursor' } }), null)
  assert.equal(grillModelFromSettings({ grillModel: { modelId: 'composer-2.5-fast' } }), null)
})