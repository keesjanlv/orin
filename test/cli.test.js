import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, parseArgs } from '../src/cli.js';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'orin.js');
const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function repo(files = {}) {
  const d = mkdtempSync(join(tmpdir(), 'orin-test-'));
  dirs.push(d);
  sh(d, 'git', 'init', '-q', '-b', 'main');
  sh(d, 'git', 'config', 'user.name', 'test');
  sh(d, 'git', 'config', 'user.email', 'test@example.invalid');
  sh(d, 'git', 'config', 'commit.gpgsign', 'false');
  write(d, files);
  if (Object.keys(files).length) commit(d, 'initial');
  return d;
}
function sh(cwd, cmd, ...args) {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function write(d, files) {
  for (const [p, content] of Object.entries(files)) {
    mkdirSync(dirname(join(d, p)), { recursive: true });
    writeFileSync(join(d, p), content);
  }
}
function commit(d, msg) {
  sh(d, 'git', 'add', '-A');
  sh(d, 'git', 'commit', '-q', '--no-verify', '-m', msg);
}
async function orin(cwd, args = [], env = {}) {
  let stdout = '';
  let stderr = '';
  const io = {
    stdout: { write: (s) => (stdout += s), isTTY: false },
    stderr: { write: (s) => (stderr += s) },
    env,
    cwd,
  };
  const code = await main(args, io);
  return { code, stdout, stderr };
}

const TEST_FILE = "import { it, expect } from 'vitest';\n\nit('adds', () => {\n  expect(1 + 1).toBe(2);\n});\n";

describe('cli', () => {
  test('outside a git repository it exits 2 with a clear message', async () => {
    const d = mkdtempSync(join(tmpdir(), 'orin-nogit-'));
    dirs.push(d);
    const r = await orin(d);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /not inside a git repository/);
  });

  test('a clean working tree passes', async () => {
    const d = repo({ 'src/a.test.ts': TEST_FILE });
    const r = await orin(d);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /No loosened guardrails/);
    assert.match(r.stdout, /0 changed files since HEAD/);
  });

  test('finds loosened guardrails in unstaged, staged and untracked files', async () => {
    const d = repo({ 'src/a.test.ts': TEST_FILE, 'tsconfig.json': '{\n  "compilerOptions": {\n    "strict": true\n  }\n}\n' });
    write(d, { 'src/a.test.ts': TEST_FILE.replace("it('adds'", "it.skip('adds'") });
    write(d, { 'tsconfig.json': '{\n  "compilerOptions": {\n    "strict": false\n  }\n}\n' });
    sh(d, 'git', 'add', 'tsconfig.json');
    write(d, { 'src/b.test.ts': "it.only('focus', () => {});\n" });
    const r = await orin(d, ['--json']);
    assert.equal(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(
      out.findings.map((f) => `${f.rule} ${f.file}:${f.line}`),
      ['test-skipped src/a.test.ts:3', 'test-focused src/b.test.ts:1', 'types-loosened tsconfig.json:3'],
    );
    assert.equal(out.since, 'HEAD');
    assert.equal(out.summary.error, 3);
  });

  test('--staged only looks at the index', async () => {
    const d = repo({ 'src/a.test.ts': TEST_FILE, 'src/b.test.ts': TEST_FILE });
    write(d, { 'src/a.test.ts': TEST_FILE.replace("it('adds'", "it.skip('adds'") });
    write(d, { 'src/b.test.ts': TEST_FILE.replace("it('adds'", "it.only('adds'") });
    sh(d, 'git', 'add', 'src/b.test.ts');
    const r = await orin(d, ['--staged', '--json']);
    assert.deepEqual(
      JSON.parse(r.stdout).findings.map((f) => f.rule),
      ['test-focused'],
    );
  });

  test('--base compares the whole branch, committed and uncommitted', async () => {
    const d = repo({ '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: npm test\n' });
    sh(d, 'git', 'checkout', '-q', '-b', 'agent/fix');
    write(d, { '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: npm test\n        continue-on-error: true\n' });
    commit(d, 'make ci green');
    write(d, { '.gitignore': 'node_modules\n' });
    const r = await orin(d, ['--base', 'main']);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /CI step allowed to fail {2}\.github\/workflows\/ci\.yml:5/);
    assert.match(r.stdout, /since main/);
    const unknown = await orin(d, ['--base', 'nope']);
    assert.equal(unknown.code, 2);
    assert.match(unknown.stderr, /unknown base "nope"/);
  });

  test('in a GitHub pull request it compares with the base branch automatically', async () => {
    const d = repo({ 'a.txt': 'a\n' });
    sh(d, 'git', 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    sh(d, 'git', 'checkout', '-q', '-b', 'feature');
    write(d, { 'pkg/a_test.go': 'package a\nfunc TestA(t *testing.T) {\n\tt.Skip("later")\n}\n' });
    commit(d, 'skip');
    const r = await orin(d, [], { GITHUB_BASE_REF: 'main', GITHUB_ACTIONS: 'true' });
    assert.equal(r.code, 1);
    assert.match(r.stdout, /since origin\/main/);
    assert.match(r.stdout, /::error file=pkg\/a_test\.go,line=3,title=orin test-skipped::test skipped/);
  });

  test('reads old and new file contents for package.json and lockfiles', async () => {
    const d = repo({ 'package.json': '{\n  "name": "x",\n  "dependencies": {\n    "a": "^1.0.0"\n  }\n}\n' });
    write(d, { 'package.json': '{\n  "name": "x",\n  "dependencies": {\n    "a": "^1.0.0",\n    "left-pad": "^1.3.0"\n  }\n}\n' });
    const r = await orin(d, ['--json']);
    assert.equal(r.code, 0);
    const f = JSON.parse(r.stdout).findings;
    assert.deepEqual(
      f.map((x) => [x.rule, x.line, x.message]),
      [['dependency-added', 5, 'new dependency: left-pad ^1.3.0']],
    );
  });

  test('.orinignore is read from the starting point, so a change cannot widen it', async () => {
    const d = repo({ '.orinignore': 'fixtures/\n', 'fixtures/x.test.ts': TEST_FILE, 'src/a.test.ts': TEST_FILE });
    write(d, { 'fixtures/x.test.ts': TEST_FILE.replace("it('adds'", "it.skip('adds'") });
    let r = await orin(d, ['--json']);
    assert.deepEqual(JSON.parse(r.stdout).findings, []);

    write(d, { '.orinignore': 'fixtures/\nsrc/\n', 'src/a.test.ts': TEST_FILE.replace("it('adds'", "it.skip('adds'") });
    r = await orin(d, ['--json']);
    assert.deepEqual(
      JSON.parse(r.stdout).findings.map((x) => x.rule),
      ['test-skipped', 'orin-ignore-changed'],
    );
  });

  test('--strict also fails on findings to review', async () => {
    const d = repo({ 'src/a.ts': 'export const a = 1;\n' });
    write(d, { 'src/a.ts': '// @ts-ignore\nexport const a = 1;\n' });
    assert.equal((await orin(d)).code, 0);
    assert.equal((await orin(d, ['--strict'])).code, 1);
  });

  test('usage errors exit 2', async () => {
    const d = repo();
    assert.equal((await orin(d, ['--wat'])).code, 2);
    assert.equal((await orin(d, ['--ignore', 'no-such-rule'])).code, 2);
    assert.equal((await orin(d, ['--staged', '--base', 'main'])).code, 2);
    assert.throws(() => parseArgs(['--base']), /needs a value/);
    assert.deepEqual(parseArgs(['--ignore=test-skipped,type-escape']).ignore, ['test-skipped', 'type-escape']);
  });

  test('help, version and rules', async () => {
    const d = repo();
    assert.match((await orin(d, ['--help'])).stdout, /Usage/);
    assert.match((await orin(d, ['--version'])).stdout, /^\d+\.\d+\.\d+\n$/);
    assert.match((await orin(d, ['rules'])).stdout, /hook-bypassed/);
  });
});

describe('binary', () => {
  test('--stdin reads any unified diff', () => {
    const d = repo();
    const diff = ['--- a/src/x.test.js', '+++ b/src/x.test.js', '@@ -1 +1 @@', "-it('a', () => {", "+it.skip('a', () => {", ''].join('\n');
    const r = spawnSync(process.execPath, [BIN, '--stdin', '--no-color'], { cwd: d, input: diff, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /test skipped {2}src\/x\.test\.js:1/);
    assert.match(r.stdout, /since the given diff/);
  });

  test('--claude-hook blocks once with a reason on stderr, then lets Claude stop', () => {
    const d = repo({ 'src/a.test.ts': TEST_FILE });
    write(d, { 'src/a.test.ts': TEST_FILE.replace("it('adds'", "it.skip('adds'") });
    const input = (active) => JSON.stringify({ hook_event_name: 'Stop', cwd: d, stop_hook_active: active });
    const first = spawnSync(process.execPath, [BIN, '--claude-hook'], { cwd: tmpdir(), input: input(false), encoding: 'utf8' });
    assert.equal(first.status, 2);
    assert.equal(first.stdout, '');
    assert.match(first.stderr, /Undo them and fix the real cause/);
    assert.match(first.stderr, /test skipped {2}src\/a\.test\.ts:3/);
    const second = spawnSync(process.execPath, [BIN, '--claude-hook'], { cwd: tmpdir(), input: input(true), encoding: 'utf8' });
    assert.equal(second.status, 0);
  });

  test('--claude-hook stays out of the way in a clean repo or outside git', () => {
    const d = repo({ 'a.txt': 'a\n' });
    const clean = spawnSync(process.execPath, [BIN, '--claude-hook'], { input: JSON.stringify({ cwd: d }), encoding: 'utf8' });
    assert.equal(clean.status, 0);
    const nogit = mkdtempSync(join(tmpdir(), 'orin-nogit-'));
    dirs.push(nogit);
    const outside = spawnSync(process.execPath, [BIN, '--claude-hook'], { input: JSON.stringify({ cwd: nogit }), encoding: 'utf8' });
    assert.equal(outside.status, 0);
  });

  test('colors only on a terminal, and NO_COLOR is respected', () => {
    const d = repo({ 'a.txt': 'a\n' });
    const plain = spawnSync(process.execPath, [BIN], { cwd: d, encoding: 'utf8' });
    assert.ok(!plain.stdout.includes('\x1b['));
    const forced = spawnSync(process.execPath, [BIN], { cwd: d, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: '' } });
    assert.ok(forced.stdout.includes('\x1b['));
    const noColor = spawnSync(process.execPath, [BIN], { cwd: d, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '1', NO_COLOR: '1' } });
    assert.ok(!noColor.stdout.includes('\x1b['));
  });
});

describe('explain and sarif', () => {
  test('orin explain <rule> prints why and what to do', async () => {
    const d = repo();
    const r = await orin(d, ['explain', 'ci-loosened']);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /^ci-loosened {2}CI and git hooks/);
    assert.match(r.stdout, /Why it matters\n {2}continue-on-error/);
    assert.match(r.stdout, /What to do instead/);
    assert.equal((await orin(d, ['explain', 'nope'])).code, 2);
    assert.match((await orin(d, ['explain'])).stdout, /Run "orin explain <rule>"/);
  });

  test('every rule has an explanation', async () => {
    const { RULES } = await import('../src/rules.js');
    const { EXPLAIN } = await import('../src/explain.js');
    for (const r of RULES) {
      assert.ok(EXPLAIN[r.id]?.why && EXPLAIN[r.id]?.fix, r.id);
    }
    assert.equal(Object.keys(EXPLAIN).length, RULES.length);
  });

  test('text output names the rule and points at orin explain', async () => {
    const d = repo({ 'src/a.test.ts': TEST_FILE });
    write(d, { 'src/a.test.ts': TEST_FILE.replace("it('adds'", "it.skip('adds'") });
    const r = await orin(d);
    assert.match(r.stdout, /test skipped {2}src\/a\.test\.ts:3 {2}test-skipped/);
    assert.match(r.stdout, /Why it matters: orin explain test-skipped/);
  });

  test('--sarif produces SARIF 2.1.0 with rules and located results', async () => {
    const d = repo({ 'src/a.test.ts': TEST_FILE, '.gitignore': '.env\n' });
    write(d, { 'src/a.test.ts': TEST_FILE.replace("it('adds'", "it.skip('adds'"), '.gitignore': '' });
    const r = await orin(d, ['--sarif']);
    assert.equal(r.code, 1);
    const s = JSON.parse(r.stdout);
    assert.equal(s.version, '2.1.0');
    const run = s.runs[0];
    assert.equal(run.tool.driver.name, 'orin');
    assert.equal(run.tool.driver.rules.length, 21);
    const byRule = Object.fromEntries(run.results.map((x) => [x.ruleId, x]));
    assert.equal(byRule['test-skipped'].level, 'error');
    assert.equal(byRule['test-skipped'].locations[0].physicalLocation.artifactLocation.uri, 'src/a.test.ts');
    assert.equal(byRule['test-skipped'].locations[0].physicalLocation.region.startLine, 3);
    assert.equal(run.tool.driver.rules[byRule['test-skipped'].ruleIndex].id, 'test-skipped');
    // findings without a line still get a valid location
    assert.equal(byRule['secret-unignored'].locations[0].physicalLocation.region.startLine, 1);
    assert.equal((await orin(d, ['--sarif', '--json'])).code, 2);
  });
});
