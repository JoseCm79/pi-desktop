import { test } from 'node:test'
import assert from 'node:assert/strict'
import { baseName, isSafeEntryName, parentDir, rangeBetween, selectionRoots, uniqueCopyName } from './tree-selection'

test('selection roots drop children of a selected folder', () => {
  assert.deepEqual(selectionRoots(['src', 'src/a.ts', 'readme.md', 'src']), ['src', 'readme.md'])
})

test('a shift range follows the visible order in either direction', () => {
  assert.deepEqual(rangeBetween(['a', 'b', 'c', 'd'], 'b', 'd'), ['b', 'c', 'd'])
  assert.deepEqual(rangeBetween(['a', 'b', 'c', 'd'], 'd', 'b'), ['b', 'c', 'd'])
  assert.deepEqual(rangeBetween(['a'], 'missing', 'a'), ['a'])
})

test('names stay inside one path segment', () => {
  assert.equal(baseName('src/app.tsx'), 'app.tsx')
  assert.equal(parentDir('src/app.tsx'), 'src')
  assert.equal(parentDir('readme.md'), '')
  assert.equal(isSafeEntryName('app.tsx'), true)
  assert.equal(isSafeEntryName('..'), false)
  assert.equal(isSafeEntryName('a/b'), false)
  assert.equal(isSafeEntryName('  '), false)
})

test('a pasted copy keeps the extension and skips taken names', () => {
  assert.equal(uniqueCopyName('note.txt', [], false), 'note.txt')
  assert.equal(uniqueCopyName('note.txt', ['note.txt'], false), 'note copy.txt')
  assert.equal(uniqueCopyName('note.txt', ['note.txt', 'note copy.txt'], false), 'note copy 2.txt')
  assert.equal(uniqueCopyName('docs.old', ['docs.old'], true), 'docs.old copy')
  assert.equal(uniqueCopyName('Note.txt', ['note.txt'], false), 'Note copy.txt')
})
