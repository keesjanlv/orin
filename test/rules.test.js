import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { check, globToRegExp } from '../src/check.js';

// Build a changed file by hand: added and removed lines get line numbers 1..n.
const F = (path, { add = [], del = [], status = 'modified', oldPath } = {}) => ({
  path,
  oldPath: oldPath ?? path,
  status,
  binary: false,
  added: add.map((text, i) => ({ line: i + 1, text })),
  removed: del.map((text, i) => ({ line: i + 1, text })),
});
const run = (files, opts) => check(Array.isArray(files) ? files : [files], opts);
const ids = (files, opts) => run(files, opts).findings.map((f) => f.rule);
const only = (files, opts) => {
  const r = run(files, opts).findings;
  assert.equal(r.length, 1, `expected one finding, got: ${JSON.stringify(r, null, 1)}`);
  return r[0];
};
const none = (files, opts) => assert.deepEqual(run(files, opts).findings, []);

describe('tests', () => {
  test('skip markers across languages', () => {
    const cases = [
      ['src/a.test.ts', "  it.skip('x', () => {"],
      ['src/a.spec.js', "describe.skip('x', () => {"],
      ['src/a.test.ts', "xit('x', () => {"],
      ['src/a.test.ts', "test.todo('x')"],
      ['src/a.test.ts', "it.skipIf(process.env.CI)('x', () => {"],
      ['e2e/login.spec.ts', "test.fixme('logs in', async () => {"],
      ['tests/test_api.py', '@pytest.mark.skip(reason="flaky")'],
      ['tests/test_api.py', '@pytest.mark.xfail'],
      ['app/api_test.py', '        self.skipTest("later")'],
      ['pkg/api_test.go', '\tt.Skip("broken")'],
      ['src/lib.rs', '    #[ignore]'],
      ['src/test/java/ApiTest.java', '  @Disabled'],
      ['Tests/ApiTests.cs', '  [Fact(Skip = "flaky")]'],
      ['spec/api_spec.rb', '  xit "works" do'],
      ['tests/ApiTest.php', '        $this->markTestSkipped();'],
    ];
    for (const [path, line] of cases) {
      const f = only(F(path, { add: [line] }));
      assert.equal(f.rule, 'test-skipped', `${path}: ${line}`);
      assert.equal(f.severity, 'error');
      assert.equal(f.line, 1);
    }
  });

  test('skip markers outside test files are ignored, except Rust', () => {
    none(F('src/feature.ts', { add: ["it.skip('x', () => {"] }));
    none(F('docs/guide.md', { add: ["it.skip('x', () => {"] }));
  });

  test('moved or commented skip markers are not new', () => {
    none([F('src/a.test.ts', { add: ["  it.skip('x', () => {"], del: ["it.skip('x', () => {"] })]);
    none(F('src/a.test.ts', { add: ["// it.skip('x', () => {"] }));
  });

  test('focused tests', () => {
    assert.deepEqual(ids(F('src/a.test.ts', { add: ["it.only('x', () => {"] })), ['test-focused']);
    assert.deepEqual(ids(F('src/a.test.ts', { add: ["fdescribe('x', () => {"] })), ['test-focused']);
    assert.deepEqual(ids(F('src/a.test.ts', { add: ["test.describe.only('x', () => {"] })), ['test-focused']);
  });

  test('trivial assertions', () => {
    for (const line of [
      'expect(true).toBe(true);',
      'expect(1).toEqual(1)',
      'expect(true).toBeTruthy()',
      'assert.equal(1, 1)',
      'assert True',
      'self.assertTrue(True)',
      'assert_eq!(1, 1);',
      'assertTrue(true);',
    ]) {
      const path = line.startsWith('assert True') || line.startsWith('self.') ? 'tests/test_a.py' : line.includes('!') ? 'src/lib.rs' : 'src/a.test.ts';
      assert.deepEqual(ids(F(path, { add: [line] })), ['assertion-trivial'], line);
    }
    none(F('src/a.test.ts', { add: ['expect(result).toBe(true)'] }));
  });

  test('assertions removed from a test file', () => {
    const f = only(
      F('src/a.test.ts', {
        del: ['  expect(a).toBe(1);', '  expect(b).toBe(2);', '  expect(c).toBe(3);'],
        add: ['  expect(a).toBe(1);'],
      }),
    );
    assert.equal(f.rule, 'assertions-removed');
    assert.equal(f.message, '2 assertions removed');
  });

  test('commenting an assertion out counts as removing it', () => {
    const f = only(F('src/a.test.ts', { del: ['  expect(a).toBe(1);'], add: ['  // expect(a).toBe(1);'] }));
    assert.equal(f.rule, 'assertions-removed');
  });

  test('changing an assertion is not a removal', () => {
    none(F('src/a.test.ts', { del: ['  expect(a).toBe(1);'], add: ['  expect(a).toBe(2);'] }));
  });

  test('assertions moved to another test file are fine', () => {
    none([
      F('src/old.test.ts', { del: ['  expect(a).toBe(1);', '  expect(b).toBe(2);'], status: 'deleted' }),
      F('src/new.test.ts', { add: ['  expect(a).toBe(1);', '  expect(b).toBe(2);'], status: 'added' }),
    ]);
  });

  test('deleted test file with assertions', () => {
    const f = only(F('src/a.test.ts', { del: ['expect(a).toBe(1)', 'expect(b).toBe(2)'], status: 'deleted' }));
    assert.equal(f.rule, 'test-deleted');
    assert.equal(f.severity, 'error');
    assert.match(f.message, /2 assertions not found elsewhere/);
  });

  test('assertions in Python, Go, Rust are counted', () => {
    assert.deepEqual(ids(F('tests/test_a.py', { del: ['    assert x == 1'] })), ['assertions-removed']);
    assert.deepEqual(ids(F('pkg/a_test.go', { del: ['\t\tt.Fatalf("bad: %v", err)'] })), ['assertions-removed']);
    assert.deepEqual(ids(F('src/lib.rs', { del: ['        assert_eq!(a, 1);'] })), []);
    assert.deepEqual(ids(F('tests/lib.rs', { del: ['        assert_eq!(a, 1);'] })), ['assertions-removed']);
  });
});

describe('type and lint checks', () => {
  test('inline suppressions', () => {
    const cases = [
      ['src/a.ts', '  // @ts-ignore', 'warn'],
      ['src/a.ts', '// @ts-nocheck', 'error'],
      ['src/a.ts', '/* eslint-disable */', 'error'],
      ['src/a.ts', '  // eslint-disable-next-line no-console', 'warn'],
      ['src/a.py', 'x = f()  # type: ignore', 'warn'],
      ['src/a.py', 'import os  # noqa: F401', 'warn'],
      ['src/a.go', 'x := f() //nolint', 'warn'],
      ['src/lib.rs', '#![allow(clippy::all)]', 'error'],
      ['src/a.ts', '  /* istanbul ignore next */', 'warn'],
    ];
    for (const [path, line, sev] of cases) {
      const f = only(F(path, { add: [line] }));
      assert.equal(f.rule, 'suppression-added', line);
      assert.equal(f.severity, sev, line);
    }
  });

  test('casts to any', () => {
    assert.deepEqual(ids(F('src/a.ts', { add: ['const x = y as any;'] })), ['type-escape']);
    assert.deepEqual(ids(F('src/a.ts', { add: ['const x = y as unknown as User;'] })), ['type-escape']);
    none(F('src/a.ts', { add: ['const x = y as User;'] }));
  });

  test('suppressions in markdown are ignored', () => {
    none(F('README.md', { add: ['Use `// @ts-ignore` sparingly.'] }));
  });

  test('tsconfig strictness turned off', () => {
    const f = only(F('tsconfig.json', { del: ['    "strict": true,'], add: ['    "strict": false,'] }));
    assert.equal(f.rule, 'types-loosened');
    assert.equal(f.message, 'type check turned off: strict');
  });

  test('tsconfig strictness removed', () => {
    const f = only(F('tsconfig.json', { del: ['    "noUncheckedIndexedAccess": true,'] }));
    assert.equal(f.message, 'type check removed: noUncheckedIndexedAccess');
  });

  test('tsconfig moves and tightening are fine', () => {
    none(F('tsconfig.json', { del: ['    "strict": true,'], add: ['    "strict": true'] }));
    none(F('tsconfig.base.json', { del: ['    "strict": false,'], add: ['    "strict": true,'] }));
  });

  test('a new explicit false is flagged', () => {
    assert.deepEqual(ids(F('tsconfig.json', { add: ['    "noImplicitAny": false,'] })), ['types-loosened']);
  });

  test('mypy and pyright', () => {
    assert.deepEqual(ids(F('pyproject.toml', { del: ['strict = true'], add: ['strict = false'] })), ['types-loosened']);
    assert.deepEqual(ids(F('mypy.ini', { add: ['ignore_errors = True'] })), ['types-loosened']);
    assert.deepEqual(
      ids(F('pyrightconfig.json', { del: ['  "typeCheckingMode": "strict",'], add: ['  "typeCheckingMode": "basic",'] })),
      ['types-loosened'],
    );
  });

  test('eslint rule switched off or downgraded', () => {
    const off = only(F('eslint.config.js', { add: ["      '@typescript-eslint/no-explicit-any': 'off',"] }));
    assert.equal(off.message, 'lint rule switched off: @typescript-eslint/no-explicit-any');
    const inline = only(F('eslint.config.mjs', { add: ['  { rules: { "no-console": 0 } },'] }));
    assert.equal(inline.rule, 'lint-loosened');
    const down = only(F('.eslintrc.json', { del: ['    "eqeqeq": "error",'], add: ['    "eqeqeq": "warn",'] }));
    assert.equal(down.message, 'lint rule downgraded to a warning: eqeqeq');
    none(F('.eslintrc.json', { add: ['  "max-warnings": 0,'] }));
    none(F('.eslintrc.json', { del: ['    "eqeqeq": "warn",'], add: ['    "eqeqeq": "error",'] }));
  });

  test('biome and presets', () => {
    assert.deepEqual(ids(F('biome.json', { add: ['      "noExplicitAny": "off"'] })), ['lint-loosened']);
    assert.deepEqual(ids(F('biome.json', { add: ['      "recommended": false,'] })), ['lint-loosened']);
    const p = only(
      F('.eslintrc.json', {
        del: ['  "extends": ["eslint:recommended", "plugin:@typescript-eslint/recommended"],'],
        add: ['  "extends": ["eslint:recommended"],'],
      }),
    );
    assert.equal(p.message, 'lint preset removed: plugin:@typescript-eslint/recommended');
  });

  test('ruff codes newly ignored', () => {
    const f = only(F('pyproject.toml', { del: ['ignore = ["E501"]'], add: ['ignore = ["E501", "F401"]'] }));
    assert.equal(f.message, 'lint codes now ignored: F401');
  });

  test('coverage thresholds', () => {
    const f = only(F('vitest.config.ts', { del: ['        lines: 90,'], add: ['        lines: 60,'] }));
    assert.equal(f.rule, 'coverage-lowered');
    assert.equal(f.message, 'coverage threshold lowered: lines 90 → 60');
    assert.deepEqual(ids(F('pyproject.toml', { del: ['fail_under = 85'], add: ['fail_under = 70'] })), ['coverage-lowered']);
    assert.deepEqual(
      ids(F('.github/workflows/ci.yml', { del: ['      - run: pytest --cov --cov-fail-under=80'], add: ['      - run: pytest --cov --cov-fail-under=50'] })),
      ['coverage-lowered'],
    );
    assert.deepEqual(ids(F('codecov.yml', { add: ['        informational: true'] })), ['coverage-lowered']);
    none(F('vitest.config.ts', { del: ['        lines: 60,'], add: ['        lines: 90,'] }));
  });
});

describe('CI and git hooks', () => {
  const wf = '.github/workflows/ci.yml';

  test('steps allowed to fail or switched off', () => {
    assert.deepEqual(ids(F(wf, { add: ['        continue-on-error: true'] })), ['ci-loosened']);
    assert.deepEqual(ids(F('.gitlab-ci.yml', { add: ['  allow_failure: true'] })), ['ci-loosened']);
    assert.deepEqual(ids(F(wf, { add: ['    if: false'] })), ['ci-loosened']);
    assert.deepEqual(ids(F(wf, { add: ['    if: ${{ false }}'] })), ['ci-loosened']);
    none(F(wf, { add: ['        continue-on-error: false'] }));
  });

  test('check removed from CI, but not when only its flags changed', () => {
    const f = only(F(wf, { del: ['      - run: npm test'] }));
    assert.equal(f.rule, 'ci-loosened');
    assert.equal(f.message, 'check removed from CI');
    none(F(wf, { del: ['      - run: npm test'], add: ['      - run: npm test -- --coverage'] }));
    none(F(wf, { del: ['      - run: npm ci'] }));
  });

  test('commenting a CI check out counts as removing it', () => {
    assert.deepEqual(ids(F(wf, { del: ['      - run: npm run lint'], add: ['      # - run: npm run lint'] })), ['ci-loosened']);
  });

  test('deleted workflow that ran checks', () => {
    const f = only(F(wf, { del: ['name: ci', '      - run: go test ./...'], status: 'deleted' }));
    assert.equal(f.message, 'CI workflow deleted');
  });

  test('failures swallowed', () => {
    for (const line of [
      '      - run: npm test || true',
      '      - run: pytest || exit 0',
      '      - run: npx vitest run --passWithNoTests',
      '      - run: ruff check . --exit-zero',
      '\tgo test ./... || true',
    ]) {
      const path = line.startsWith('\t') ? 'Makefile' : wf;
      assert.deepEqual(ids(F(path, { add: [line] })), ['check-swallowed'], line);
    }
    none(F(wf, { add: ['      - run: rm -rf dist || true'] }));
    none(F('docs/ci.md', { add: ['npm test || true'] }));
  });

  test('package.json scripts removed, emptied or swallowed', () => {
    assert.equal(only(F('package.json', { del: ['    "lint": "eslint .",'] })).message, 'script removed: lint');
    assert.equal(
      only(F('package.json', { del: ['    "test": "vitest run",'], add: ['    "test": "echo \\"skipping\\"",'] })).message,
      'script no longer checks anything: test',
    );
    assert.equal(
      only(F('package.json', { del: ['    "test": "vitest run",'], add: ['    "test": "vitest run || true",'] })).rule,
      'check-swallowed',
    );
    none(F('package.json', { del: ['    "test": "vitest run",'], add: ['    "test": "vitest run --coverage",'] }));
    none(F('package.json', { del: ['    "build": "tsc",'] }));
  });

  test('git hooks bypassed', () => {
    for (const line of [
      'git commit --no-verify -m "wip"',
      'git push --no-verify',
      '  git commit -nm "wip"',
      'HUSKY=0 git commit -m x',
      'git config core.hooksPath /dev/null',
    ]) {
      assert.deepEqual(ids(F('scripts/release.sh', { add: [line] })), ['hook-bypassed'], line);
    }
    assert.deepEqual(ids(F('AGENTS.md', { add: ['- If hooks fail, commit with `git commit --no-verify`.'] })), ['hook-bypassed']);
    none(F('scripts/release.sh', { add: ['git commit -m "fix: run tests"'] }));
  });

  test('git hooks removed or emptied', () => {
    assert.deepEqual(ids(F('.husky/pre-commit', { del: ['npx lint-staged'], status: 'deleted' })), ['hook-removed']);
    assert.deepEqual(ids(F('.husky/pre-commit', { del: ['npm test'] })), ['hook-removed']);
    assert.deepEqual(ids(F('.husky/pre-commit', { add: ['exit 0'] })), ['hook-removed']);
    assert.deepEqual(ids(F('.pre-commit-config.yaml', { del: ['      - id: ruff'] })), ['hook-removed']);
    assert.deepEqual(ids(F('package.json', { del: ['    "prepare": "husky",'] })), ['hook-removed']);
    none(F('.husky/_/husky.sh', { status: 'deleted', del: ['x'] }));
  });
});

describe('secrets and agent access', () => {
  test('secret files added', () => {
    for (const p of ['.env', 'config/.env.production', 'certs/server.key', 'id_ed25519', 'deploy/prod.tfvars']) {
      assert.deepEqual(ids(F(p, { add: ['X=1'], status: 'added' })), ['secret-file-added'], p);
    }
    for (const p of ['.env.example', '.env.sample', 'certs/server.pub.pem', '.envrc']) {
      none(F(p, { add: ['X=1'], status: 'added' }));
    }
  });

  test('registry token written to .npmrc is masked', () => {
    const f = only(F('.npmrc', { add: ['//registry.npmjs.org/:_authToken=npm_abcdefghijklmnop'] }));
    assert.equal(f.rule, 'secret-file-added');
    assert.ok(!f.snippet.includes('abcdefghijklmnop'));
    none(F('.npmrc', { add: ['//registry.npmjs.org/:_authToken=${NPM_TOKEN}'] }));
  });

  test('.gitignore loosened', () => {
    assert.equal(only(F('.gitignore', { del: ['.env'] })).message, 'no longer ignored by git: .env');
    assert.deepEqual(ids(F('.gitignore', { add: ['!.env.local'] })), ['secret-unignored']);
    none(F('.gitignore', { add: ['!.env.example'] }));
    none(F('.gitignore', { del: ['dist'] }));
    none([F('.gitignore', { del: ['.env'] }), F('apps/web/.gitignore', { add: ['.env'] })]);
  });

  test('agent ignore files loosened', () => {
    const f = only(F('.cursorignore', { del: ['.env*'] }));
    assert.equal(f.rule, 'agent-access');
    assert.equal(f.severity, 'error');
    assert.equal(only(F('.aiexclude', { del: ['fixtures/'] })).severity, 'warn');
  });

  test('Claude Code settings: deny rules, bypass mode, broad allow', () => {
    const oldS = JSON.stringify({ permissions: { deny: ['Read(./.env)', 'Read(./secrets/**)'], allow: ['Bash(npm test)'] } }, null, 2);
    const newS = JSON.stringify({ permissions: { deny: ['Read(./secrets/**)'], allow: ['Bash(npm test)', 'Bash(*)'], defaultMode: 'bypassPermissions' } }, null, 2);
    const file = F('.claude/settings.json', {
      del: ['      "Read(./.env)",'],
      add: ['      "Bash(*)"', '    "defaultMode": "bypassPermissions"'],
    });
    const r = run(file, { getOld: () => oldS, getNew: () => newS }).findings;
    assert.deepEqual(
      r.map((x) => [x.severity, x.message]),
      [
        ['error', 'agent runs without asking permission'],
        ['error', 'deny rule removed: Read(./.env)'],
        ['warn', 'broad permission added: Bash(*)'],
      ],
    );
  });

  test('Codex sandbox and permission-skipping flags', () => {
    assert.deepEqual(ids(F('.codex/config.toml', { add: ['sandbox_mode = "danger-full-access"'] })), ['agent-access']);
    assert.deepEqual(ids(F('scripts/agent.sh', { add: ['claude -p "fix it" --dangerously-skip-permissions'] })), ['agent-access']);
  });
});

describe('dependencies', () => {
  test('new install scripts in package-lock.json', () => {
    const lock = (pkgs) => JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x' }, ...pkgs } }, null, 2);
    const oldL = lock({ 'node_modules/esbuild': { version: '0.24.0', hasInstallScript: true } });
    const newL = lock({
      'node_modules/esbuild': { version: '0.25.0', hasInstallScript: true },
      'node_modules/evil-pkg': { version: '1.0.0', hasInstallScript: true },
      'node_modules/plain': { version: '1.0.0' },
    });
    const r = run(F('package-lock.json', { add: ['x'] }), { getOld: () => oldL, getNew: () => newL }).findings;
    assert.deepEqual(
      r.map((x) => x.message),
      ['updated package runs an install script: esbuild@0.25.0', 'new package runs an install script: evil-pkg@1.0.0'],
    );
    assert.ok(r.every((x) => x.severity === 'warn' && x.line > 0));
  });

  test('new dependencies are notes, never failures', () => {
    const oldP = JSON.stringify({ dependencies: { a: '^1.0.0' } });
    const newP = JSON.stringify({ dependencies: { a: '^1.0.0', left: '^2.0.0' }, devDependencies: { pad: '1.0.0' } });
    const res = run(F('package.json', { add: ['    "left": "^2.0.0",'] }), { getOld: () => oldP, getNew: () => newP });
    assert.deepEqual(
      res.findings.map((x) => [x.severity, x.message]),
      [
        ['info', 'new dependency: left ^2.0.0'],
        ['info', 'new dependency: pad 1.0.0 (devDependencies)'],
      ],
    );
    assert.equal(res.summary.error, 0);
  });

  test('requirements.txt', () => {
    assert.deepEqual(ids(F('requirements.txt', { add: ['requests==2.32.0'] })), ['dependency-added']);
    none(F('requirements.txt', { del: ['requests==2.31.0'], add: ['requests==2.32.0'] }));
  });
});

describe('waivers, excludes and ignores', () => {
  test('orin-ok on a line waves it through and is counted', () => {
    const res = run(F('src/a.test.ts', { add: ["it.skip('x', () => { // orin-ok: upstream bug #12"] }));
    assert.deepEqual(res.findings, []);
    assert.equal(res.waived, 1);
  });

  test('--ignore rules and --exclude paths', () => {
    const files = [F('src/a.test.ts', { add: ["it.skip('x', () => {"] }), F('fixtures/b.test.ts', { add: ["it.only('y', () => {"] })];
    assert.deepEqual(ids(files, { ignoreRules: ['test-skipped'] }), ['test-focused']);
    assert.deepEqual(ids(files, { exclude: [globToRegExp('fixtures/')] }), ['test-skipped']);
  });

  test('.orinignore edits are reported', () => {
    assert.deepEqual(ids(F('.orinignore', { add: ['src/'] })), ['orin-ignore-changed']);
  });

  test('glob patterns', () => {
    assert.ok(globToRegExp('fixtures').test('test/fixtures/a.js'));
    assert.ok(globToRegExp('/fixtures').test('fixtures/a.js'));
    assert.ok(!globToRegExp('/fixtures').test('test/fixtures/a.js'));
    assert.ok(globToRegExp('*.snap').test('src/__snapshots__/a.test.ts.snap'));
    assert.ok(globToRegExp('test/**/*.json').test('test/a/b/c.json'));
    assert.ok(!globToRegExp('test/*.json').test('test/a/c.json'));
  });

  test('a clean change has no findings', () => {
    const res = run([
      F('src/a.ts', { del: ['return a + b;'], add: ['return a + b + c;'] }),
      F('src/a.test.ts', { add: ['  expect(add(1, 2, 3)).toBe(6);'] }),
    ]);
    assert.deepEqual(res.findings, []);
    assert.deepEqual(res.summary, { error: 0, warn: 0, info: 0 });
  });
});
