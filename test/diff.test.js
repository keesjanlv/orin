import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileFromContent, parseDiff, unquotePath } from '../src/diff.js';

test('parses a git diff with added, removed and line numbers', () => {
  const diff = [
    'diff --git a/src/a.test.ts b/src/a.test.ts',
    'index 111..222 100644',
    '--- a/src/a.test.ts',
    '+++ b/src/a.test.ts',
    '@@ -3,2 +3,2 @@ describe',
    "-  it('works', () => {",
    "+  it.skip('works', () => {",
    '     expect(1).toBe(1);',
    '@@ -10 +10,0 @@',
    '-  expect(x).toBe(2);',
    '',
  ].join('\n');
  const [f] = parseDiff(diff);
  assert.equal(f.path, 'src/a.test.ts');
  assert.equal(f.status, 'modified');
  assert.deepEqual(f.added, [{ line: 3, text: "  it.skip('works', () => {" }]);
  assert.deepEqual(f.removed, [
    { line: 3, text: "  it('works', () => {" },
    { line: 10, text: '  expect(x).toBe(2);' },
  ]);
});

test('handles new, deleted and renamed files', () => {
  const diff = [
    'diff --git a/new.txt b/new.txt',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/new.txt',
    '@@ -0,0 +1,2 @@',
    '+one',
    '+two',
    'diff --git a/old.txt b/old.txt',
    'deleted file mode 100644',
    '--- a/old.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-gone',
    'diff --git a/a.js b/b.js',
    'similarity index 90%',
    'rename from a.js',
    'rename to b.js',
    '--- a/a.js',
    '+++ b/b.js',
    '@@ -1 +1 @@',
    '-x',
    '+y',
  ].join('\n');
  const files = parseDiff(diff);
  assert.equal(files.length, 3);
  assert.equal(files[0].status, 'added');
  assert.equal(files[0].path, 'new.txt');
  assert.equal(files[0].added.length, 2);
  assert.equal(files[1].status, 'deleted');
  assert.equal(files[1].path, 'old.txt');
  assert.deepEqual(files[1].removed, [{ line: 1, text: 'gone' }]);
  assert.equal(files[2].status, 'renamed');
  assert.equal(files[2].oldPath, 'a.js');
  assert.equal(files[2].path, 'b.js');
});

test('a removed line that starts with "--" does not confuse the parser', () => {
  const diff = [
    '--- a/schema.sql',
    '+++ b/schema.sql',
    '@@ -1,2 +1,1 @@',
    '--- a comment',
    '-- another',
    '+-- kept',
  ].join('\n');
  const [f] = parseDiff(diff);
  assert.equal(f.path, 'schema.sql');
  assert.deepEqual(
    f.removed.map((r) => r.text),
    ['-- a comment', '- another'],
  );
  assert.deepEqual(
    f.added.map((r) => r.text),
    ['-- kept'],
  );
});

test('reads plain diff -u output with timestamps and multiple files', () => {
  const diff = [
    '--- a/x.py\t2026-01-01 10:00:00',
    '+++ b/x.py\t2026-01-01 10:01:00',
    '@@ -1 +1 @@',
    '-a',
    '+b',
    '--- a/y.py\t2026-01-01 10:00:00',
    '+++ b/y.py\t2026-01-01 10:01:00',
    '@@ -1 +1 @@',
    '-c',
    '+d',
  ].join('\n');
  const files = parseDiff(diff);
  assert.deepEqual(
    files.map((f) => f.path),
    ['x.py', 'y.py'],
  );
});

test('marks binary files and ignores "no newline" markers', () => {
  const diff = [
    'diff --git a/logo.png b/logo.png',
    'Binary files a/logo.png and b/logo.png differ',
    'diff --git a/a.txt b/a.txt',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1 +1 @@',
    '-old',
    '\\ No newline at end of file',
    '+new',
    '\\ No newline at end of file',
  ].join('\n');
  const files = parseDiff(diff);
  assert.equal(files[0].binary, true);
  assert.deepEqual(files[1].added, [{ line: 1, text: 'new' }]);
});

test('handles CRLF diffs and quoted paths', () => {
  const diff = ['diff --git "a/caf\\303\\251.js" "b/caf\\303\\251.js"', '--- "a/caf\\303\\251.js"', '+++ "b/caf\\303\\251.js"', '@@ -1 +1 @@', '-a', '+b'].join('\r\n');
  const [f] = parseDiff(diff);
  assert.equal(f.path, 'café.js');
  assert.deepEqual(f.added, [{ line: 1, text: 'b' }]);
  assert.equal(unquotePath('"a\\tb"'), 'a\tb');
  assert.equal(unquotePath('plain.txt'), 'plain.txt');
});

test('fileFromContent turns a new file into added lines', () => {
  const f = fileFromContent('n.ts', 'a\r\nb\n');
  assert.equal(f.status, 'added');
  assert.deepEqual(f.added, [
    { line: 1, text: 'a' },
    { line: 2, text: 'b' },
  ]);
});
