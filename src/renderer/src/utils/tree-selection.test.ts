import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  arrowAction,
  baseName,
  clipboardFrom,
  createDestination,
  dragPastThreshold,
  dropDirectory,
  isSafeEntryName,
  nameSelectionEnd,
  parentDir,
  pasteOps,
  rangeBetween,
  rowClick,
  selectionRoots,
  TREE_MENU_IDS,
  uniqueCopyName,
} from './tree-selection'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..')
const treeLocaleKeys = ['nameLabel', 'cut', 'copyPath', 'copyRelativePath', 'replaceConfirm'] as const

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

const visibleRows = ['src', 'src/a.ts', 'src/b.ts', 'readme.md']
const expandedSrc = new Set(['src'])
const isTreeDir = (path: string) => path === 'src'
const firstTreeChild = (path: string) => (path === 'src' ? 'src/a.ts' : null)

function arrowCtx(selected: string | null, expanded: ReadonlySet<string> = expandedSrc) {
  return {
    visible: visibleRows,
    selected,
    expanded,
    isDirectory: isTreeDir,
    firstChild: firstTreeChild,
  }
}

test('arrow down and up with no selection pick visible ends', () => {
  assert.deepEqual(arrowAction('ArrowDown', arrowCtx(null)), { kind: 'select', path: 'src' })
  assert.deepEqual(arrowAction('ArrowUp', arrowCtx(null)), { kind: 'select', path: 'readme.md' })
})

test('arrow left on an expanded folder collapses it', () => {
  assert.deepEqual(arrowAction('ArrowLeft', arrowCtx('src')), { kind: 'collapse', path: 'src' })
})

test('arrow left on a nested file selects the parent folder', () => {
  assert.deepEqual(arrowAction('ArrowLeft', arrowCtx('src/a.ts')), { kind: 'select', path: 'src' })
})

test('arrow right expands a closed folder or selects its first child', () => {
  assert.deepEqual(arrowAction('ArrowRight', arrowCtx('src', new Set())), { kind: 'expand', path: 'src' })
  assert.deepEqual(arrowAction('ArrowRight', arrowCtx('src')), { kind: 'select', path: 'src/a.ts' })
})

test('arrow down at the last visible row is a no-op', () => {
  assert.deepEqual(arrowAction('ArrowDown', arrowCtx('readme.md')), { kind: 'none' })
})

test('rowClick maps modifiers and entry kind to select, range, toggle, or open', () => {
  assert.deepEqual(rowClick('src', true, { shiftKey: false, toggleKey: false, hasAnchor: false }), {
    kind: 'select-dir',
    path: 'src',
  })
  assert.deepEqual(rowClick('src/a.ts', false, { shiftKey: false, toggleKey: false, hasAnchor: false }), {
    kind: 'open-file',
    path: 'src/a.ts',
  })
  assert.deepEqual(rowClick('src/b.ts', false, { shiftKey: true, toggleKey: false, hasAnchor: true }), {
    kind: 'range',
    path: 'src/b.ts',
  })
  assert.deepEqual(rowClick('readme.md', false, { shiftKey: false, toggleKey: true, hasAnchor: false }), {
    kind: 'toggle',
    path: 'readme.md',
  })
})

test('dragPastThreshold needs a four-pixel movement', () => {
  assert.equal(dragPastThreshold(3, 0), false)
  assert.equal(dragPastThreshold(4, 0), true)
  assert.equal(dragPastThreshold(0, 4), true)
})

test('createDestination and dropDirectory pick parent dirs for files', () => {
  assert.equal(createDestination(['src/a.ts'], false), 'src')
  assert.equal(dropDirectory('src/a.ts', false), 'src')
  assert.equal(createDestination(['src'], true), 'src')
  assert.equal(dropDirectory('src', true), 'src')
})

test('TREE_MENU_IDS follows the explorer context-menu order', () => {
  assert.deepEqual([...TREE_MENU_IDS], [
    'new-file',
    'new-folder',
    'cut',
    'copy',
    'paste',
    'copy-path',
    'copy-relative-path',
    'rename',
    'delete',
  ])
})

test('file-tree.tsx wires clipboard, rename input, and drops without window.prompt', () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../components/file-tree.tsx'), 'utf8')
  assert.doesNotMatch(source, /window\.prompt/)
  assert.match(source, /clipboardFrom\('cut'/)
  assert.match(source, /TreeNameInput/)
  assert.match(source, /performDrop/)
  assert.match(source, /TREE_MENU_IDS\.map/)
  assert.match(source, /rowClick/)
  assert.match(source, /dragPastThreshold/)
})

test('nameSelectionEnd highlights file stems but keeps dotfiles and folders whole', () => {
  assert.equal(nameSelectionEnd('app.tsx', false), 3)
  assert.equal(nameSelectionEnd('.gitignore', false), 10)
  assert.equal(nameSelectionEnd('docs.old', true), 8)
})

test('TreeNameInput declares rename field props and keyboard handling', () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../components/tree-name-input.tsx'), 'utf8')
  assert.match(source, /export function TreeNameInput/)
  for (const prop of ['initial', 'selectEnd', 'label', 'onCommit', 'onCancel'] as const) {
    assert.match(source, new RegExp(prop))
  }
  assert.match(source, /setSelectionRange\(0, selectEnd\)/)
  assert.match(source, /event\.key === 'Enter'/)
  assert.match(source, /event\.key === 'Escape'/)
})

test('new file-tree strings exist in every locale', () => {
  for (const locale of ['en', 'ru', 'tr', 'uk', 'zh-Hans'] as const) {
    const catalog = JSON.parse(
      readFileSync(join(repoRoot, `resources/locales/${locale}/translation.json`), 'utf8')
    ) as { files?: { tree?: Record<string, string> } }
    for (const key of treeLocaleKeys) {
      assert.ok(catalog.files?.tree?.[key], `${locale} missing files.tree.${key}`)
    }
  }
})
