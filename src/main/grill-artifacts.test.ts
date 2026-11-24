import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  GRILL_ARTIFACTS_MISSING_ERROR,
  featureIdFromGrillYaml,
  grillArtifactPaths,
  splitGrillArtifacts,
} from './grill-artifacts'

test('splitGrillArtifacts takes the yaml fence and the verifier commands', () => {
  const text = [
    '```yaml',
    'schema_version: 1',
    'feature:',
    '  id: demo',
    '```',
    '```json',
    '{"schema_version":1,"commands":[" node --test a.test.ts "]}',
    '```',
  ].join('\n')
  const split = splitGrillArtifacts(text)
  assert.match(split.yaml, /id: demo/)
  assert.deepEqual(split.verifier.commands, ['node --test a.test.ts'])
  assert.equal(split.verifier.schema_version, 1)
})

test('paths sit next to each other under the project spec dir', () => {
  assert.deepEqual(grillArtifactPaths('C:/repo', '2026-11-24', 'demo'), {
    specPath: 'C:/repo/docs/superpowers/specs/2026-11-24-demo.yaml',
    verifierPath: 'C:/repo/docs/superpowers/specs/2026-11-24-demo-verifier.json',
  })
})

test('splitGrillArtifacts rejects a missing fence', () => {
  assert.throws(() => splitGrillArtifacts('```yaml\nx: 1\n```'), (error: unknown) => {
    return error instanceof Error && error.message === GRILL_ARTIFACTS_MISSING_ERROR
  })
})

test('featureIdFromGrillYaml reads feature.id', () => {
  assert.equal(
    featureIdFromGrillYaml('schema_version: 1\nfeature:\n  id: my-feature\n'),
    'my-feature',
  )
})