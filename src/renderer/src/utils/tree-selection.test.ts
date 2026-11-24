import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  baseName,
  clipboardFrom,
  isSafeEntryName,
  parentDir,
  pasteOps,
  rangeBetween,
  selectionRoots,
  uniqueCopyName,
} from './tree-selection'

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

test('clipboardFrom keeps copy roots without nested children', () => {
  const clip = clipboardFrom('copy', ['src', 'src/a.ts', 'note.txt'])
  assert.equal(clip.mode, 'copy')
  assert.deepEqual(clip.paths, ['src', 'note.txt'])
})

test('copy paste reserves names under the destination folder', () => {
  const clip = clipboardFrom('copy', ['src', 'src/a.ts', 'note.txt'])
  const isDir = (path: string) => path === 'src'
  const ops = pasteOps(clip, 'docs', ['note.txt'], isDir)
  assert.deepEqual(
    ops.map((op) => op.to),
    ['docs/src', 'docs/note copy.txt']
  )
})

test('cut paste into the current parent is a no-op', () => {
  const clip = clipboardFrom('cut', ['src/note.txt'])
  const ops = pasteOps(clip, 'src', [], () => false)
  assert.deepEqual(ops, [])
})

test('cut paste into a descendant throws into-self', () => {
  const clip = clipboardFrom('cut', ['src'])
  assert.throws(() => pasteOps(clip, 'src/inner', [], () => true), (error: Error) => error.message === 'into-self')
})
