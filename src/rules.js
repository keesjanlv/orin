// Every rule looks at the changed lines and reports a guardrail that got looser.
// Rules are deliberately plain: regular expressions over added and removed lines,
// plus a few semantic comparisons when the old and new file contents are known.

import {
  basename,
  isAgentIgnore,
  isClaudeSettings,
  isCode,
  isCodexConfig,
  isCiFile,
  isCoverageConfig,
  isGitignore,
  isHookFile,
  isLintConfig,
  isMarkdown,
  isNpmLock,
  isPackageJson,
  isPnpmLock,
  isPyTypeConfig,
  isRequirements,
  isSecretFile,
  isTestFile,
  isTsConfig,
  lang,
} from './paths.js';

// ---------------------------------------------------------------------------
// Shared helpers

export const norm = (s) => s.trim().replace(/\s+/g, ' ');

const COMMENT = /^\s*(\/\/|\/\*|\*(?!\*?\s*\/)|#(?![[!])|<!--|--\s|;;)/;
export const isComment = (s) => COMMENT.test(s);
const WAIVE = /\borin-ok\b/i;

function counter(lines) {
  const m = new Map();
  for (const l of lines) {
    const k = norm(l.text);
    if (!k) continue;
    m.set(k, (m.get(k) || 0) + 1);
  }
  return m;
}

function take(map, key) {
  const n = map.get(key) || 0;
  if (n <= 0) return false;
  map.set(key, n - 1);
  return true;
}

const clip = (s, n = 110) => {
  const t = s.trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

function finding(rule, severity, file, line, message, snippet) {
  const f = { rule, severity, file, message };
  if (line) f.line = line;
  if (snippet) f.snippet = clip(snippet);
  return f;
}

// Shell and tool invocations that *check* something.
export const CHECK_CMD = new RegExp(
  [
    String.raw`\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|tests|lint|typecheck|type-check|types|check|verify|validate)(?::[\w:-]+)?\b`,
    String.raw`\b(?:npm|pnpm|yarn|bun)\s+run\s+ci\b`,
    String.raw`\b(?:npx|pnpx|bunx|pnpm\s+exec|yarn\s+exec)\s+(?:tsc|eslint|vitest|jest|mocha|ava|biome|oxlint|playwright\s+test|cypress\s+run|prettier\s+(?:--check|-c))`,
    String.raw`\b(?:pytest|tox|nox|mypy|pyright|basedpyright|ruff\s+(?:check|format\s+--check)|flake8|pylint|bandit)\b`,
    String.raw`\bgo\s+(?:test|vet)\b`,
    String.raw`\bgolangci-lint\b`,
    String.raw`\bcargo\s+(?:test|clippy|check|nextest)\b`,
    String.raw`\bmake\s+(?:test|lint|check|verify|ci)\b`,
    String.raw`\bjust\s+(?:test|lint|check|verify|ci)\b`,
    String.raw`\b(?:bundle\s+exec\s+)?(?:rspec|rubocop|rake\s+test)\b`,
    String.raw`\b(?:phpunit|phpstan|psalm|pest)\b`,
    String.raw`\b(?:mvn|mvnw|\.\/mvnw)\s+[^\n]*\b(?:test|verify)\b`,
    String.raw`\b(?:gradle|gradlew|\.\/gradlew)\s+[^\n]*\b(?:test|check)\b`,
    String.raw`\bdotnet\s+test\b`,
    String.raw`\bswift\s+test\b`,
    String.raw`\bdeno\s+(?:test|lint|check)\b`,
    String.raw`(?:^|[\s"'\`;&|(])(?:tsc|eslint|vitest|jest|mocha|biome|oxlint|vue-tsc|svelte-check|astro\s+check)(?=$|[\s"'\`;&|)])`,
  ].join('|'),
);

const CHECK_CMD_G = new RegExp(CHECK_CMD.source, 'g');
export const checkCommands = (text) => [...text.matchAll(CHECK_CMD_G)].map((m) => norm(m[0]));

const SWALLOW =
  /\|\|\s*(?:true\b|:|exit\s+0\b|echo\b)|;\s*(?:true|exit\s+0)\s*(?:["'`]|$)|--passWithNoTests\b|--pass-with-no-tests\b|--exit-zero\b|--no-fail-on-error\b|--max-warnings[= ](?:-1|\d{3,})\b|--noEmitOnError\s+false\b|--no-error-on-unmatched-pattern\b/;

const SECRET_IGNORE =
  /\.env\b|\.env\*|\*\.env|\.pem\b|\.key\b|\.p12\b|\.pfx\b|\.p8\b|id_rsa|id_ed25519|id_ecdsa|secret|credential|\.tfvars|\.tfstate|\.npmrc|\.pypirc|\.netrc|service[-_]?account|\.keystore|\.jks\b|private/i;
const EXAMPLE_FILE = /\.(example|sample|template|tmpl|dist|defaults?|schema)\b/i;

function parseJson(text) {
  if (text == null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // tolerate comments and trailing commas (tsconfig, settings files)
    try {
      const stripped = text
        .replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str ?? '')
        .replace(/,(\s*[}\]])/g, '$1');
      return JSON.parse(stripped);
    } catch {
      return undefined;
    }
  }
}

// ---------------------------------------------------------------------------
// Tests

const SKIP = {
  js: [
    /\b(?:it|test|describe|context|suite|specify|bench)(?:\.(?:concurrent|sequential|each\([^)]*\)))?\.(?:skip|skipIf|todo)\b/,
    /\bx(?:it|test|describe|context|specify)\s*\(/,
    /\btest\.fixme\s*\(/,
    /\bthis\.skip\s*\(\s*\)/,
  ],
  py: [
    /@pytest\.mark\.(?:skip|skipif|xfail)\b/,
    /\bpytest\.(?:skip|xfail)\s*\(/,
    /@unittest\.(?:skip|skipIf|skipUnless|expectedFailure)\b/,
    /\bself\.skipTest\s*\(/,
    /\braise\s+(?:unittest\.)?SkipTest\b/,
  ],
  go: [/\.Skip(?:f|Now)?\s*\(/],
  rust: [/#\[\s*ignore\b/],
  jvm: [/@(?:Disabled|Ignore)\b/],
  dotnet: [/\[\s*(?:Fact|Theory|Test|TestMethod)\s*\([^)\]]*\bSkip\s*=/, /\[\s*Ignore\b/],
  ruby: [/^\s*(?:xit|xdescribe|xcontext|xspecify|xscenario)\b/, /^\s*(?:skip|pending)\b/],
  php: [/markTest(?:Skipped|Incomplete)\s*\(/],
  swift: [/\bXCTSkip(?:If|Unless)?\b/, /\.disabled\s*\(/],
};

const FOCUS = {
  js: [/\b(?:it|test|describe|context|suite|specify)(?:\.describe)?\.only\s*\(/, /\bf(?:it|describe|context)\s*\(/],
  ruby: [/^\s*f(?:it|describe|context)\b/],
};

const ASSERT = {
  js: [/\bexpect(?:TypeOf)?\s*\(/g, /\bassert(?:\.\w+)?\s*\(/g, /\.should\b/g],
  py: [/\bassert\b/g, /\bself\.assert\w*\s*\(/g, /\bpytest\.raises\b/g],
  go: [/\b(?:assert|require)\.\w+\s*\(/g, /\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(/g],
  rust: [/\b(?:assert|assert_eq|assert_ne|debug_assert|debug_assert_eq|debug_assert_ne|assert_matches)!\s*\(/g],
  jvm: [/\bassert(?:[A-Z]\w*)?\s*\(/g, /\bshould\w*\b/g],
  dotnet: [/\bAssert\.\w+\s*\(/g, /\.Should\(\)/g],
  ruby: [/\bexpect\s*[({]/g, /\bassert\w*\b/g, /\.should\b/g],
  php: [/->assert\w+\s*\(/g, /\bself::assert\w+\s*\(/g, /\bexpect\s*\(/g],
  swift: [/\bXCTAssert\w*\s*\(/g, /#expect\s*\(/g, /#require\s*\(/g],
  c: [/\b(?:ASSERT|EXPECT)_\w+\s*\(/g, /\bREQUIRE\s*\(/g, /\bCHECK\s*\(/g],
};

const TRIVIAL = [
  /\bexpect\s*\(\s*(true|false|null|undefined|\d+|'[^']*'|"[^"]*")\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(\s*\1\s*\)/,
  /\bexpect\s*\(\s*true\s*\)\s*\.\s*(?:toBeTruthy\s*\(\s*\)|to\.be\.(?:true|ok)\b)/,
  /\bexpect\s*\(\s*false\s*\)\s*\.\s*(?:toBeFalsy\s*\(\s*\)|to\.be\.false\b)/,
  /\bassert(?:\.ok)?\s*\(\s*true\s*\)/,
  /\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(\s*(true|false|null|\d+|'[^']*'|"[^"]*")\s*,\s*\1\s*\)/,
  /^\s*assert\s+True\s*(?:#.*)?$/,
  /^\s*assert\s+(\d+|True|None|'[^']*'|"[^"]*")\s*==\s*\1\s*(?:#.*)?$/,
  /\bself\.assertTrue\s*\(\s*True\s*\)/,
  /\bself\.assertEqual\s*\(\s*(\d+|True|None|'[^']*'|"[^"]*")\s*,\s*\1\s*\)/,
  /\bassert!\s*\(\s*true\s*\)/,
  /\bassert_eq!\s*\(\s*(true|false|\d+|"[^"]*")\s*,\s*\1\s*\)/,
  /\bassertTrue\s*\(\s*true\s*\)/,
  /\bAssert\.(?:True|IsTrue)\s*\(\s*true\s*\)/,
  /\bXCTAssertTrue\s*\(\s*true\s*\)/,
  /#expect\s*\(\s*true\s*\)/,
  /->assertTrue\s*\(\s*true\s*\)/,
];

function countAssertions(text, language) {
  if (isComment(text)) return 0;
  const pats = ASSERT[language] || ASSERT.js;
  let n = 0;
  for (const re of pats) {
    re.lastIndex = 0;
    const m = text.match(re);
    if (m) n += m.length;
  }
  return n;
}

function ruleTestMarkers(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (f.status === 'deleted') continue;
    const l = lang(f.path);
    if (!l) continue;
    const inTests = isTestFile(f.path) || l === 'rust';
    if (!inTests) continue;
    for (const a of f.added) {
      if (ctx.waived(a) || ctx.movedAdd(a) || isComment(a.text)) continue;
      if ((SKIP[l] || []).some((re) => re.test(a.text))) {
        out.push(finding('test-skipped', 'error', f.path, a.line, 'test skipped', a.text));
      } else if ((FOCUS[l] || []).some((re) => re.test(a.text))) {
        out.push(finding('test-focused', 'error', f.path, a.line, 'only this test runs, the rest are skipped', a.text));
      } else if (TRIVIAL.some((re) => re.test(a.text))) {
        out.push(finding('assertion-trivial', 'error', f.path, a.line, 'assertion that can never fail', a.text));
      }
    }
  }
  return out;
}

function ruleAssertions(ctx) {
  const out = [];
  // Lines that appear on both sides (anywhere) count as moved, not lost.
  const addedPool = new Map(ctx.addedPool);
  const removedPool = new Map(ctx.removedPool);
  const stats = new Map();
  const stat = (p) => {
    if (!stats.has(p)) stats.set(p, { lost: 0, gained: 0, total: 0, firstLost: null });
    return stats.get(p);
  };
  for (const f of ctx.files) {
    const l = lang(f.path) || 'js';
    if (isTestFile(f.oldPath)) {
      for (const r of f.removed) {
        const n = countAssertions(r.text, l);
        if (!n) continue;
        const s = stat(f.path);
        s.total += n;
        if (take(addedPool, norm(r.text))) continue;
        s.lost += n;
        if (!s.firstLost) s.firstLost = r;
      }
    }
    if (isTestFile(f.path) && f.status !== 'deleted') {
      for (const a of f.added) {
        const n = countAssertions(a.text, l);
        if (!n) continue;
        if (take(removedPool, norm(a.text))) continue;
        stat(f.path).gained += n;
      }
    }
  }
  for (const f of ctx.files) {
    const s = stats.get(f.path);
    if (f.status === 'deleted') {
      if (!isTestFile(f.path)) continue;
      if (s && s.lost > 0) {
        out.push(
          finding(
            'test-deleted',
            'error',
            f.path,
            null,
            `test file deleted (${s.lost} assertion${s.lost === 1 ? '' : 's'} not found elsewhere)`,
          ),
        );
      } else if (!s || s.total === 0) {
        out.push(finding('test-deleted', 'warn', f.path, null, 'test file deleted'));
      }
      continue;
    }
    if (!s) continue;
    const net = s.lost - s.gained;
    if (net > 0) {
      const msg =
        s.gained > 0
          ? `${net} fewer assertion${net === 1 ? '' : 's'} (${s.lost} removed, ${s.gained} added)`
          : `${net} assertion${net === 1 ? '' : 's'} removed`;
      out.push(finding('assertions-removed', 'error', f.path, null, msg, s.firstLost && '- ' + s.firstLost.text.trim()));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Type and lint checks

const SUPPRESS = [
  [/@ts-nocheck\b/, 'TypeScript checking off for the whole file', true],
  [/@ts-ignore\b/, 'TypeScript error silenced'],
  [/@ts-expect-error\b/, 'TypeScript error silenced'],
  [/eslint-disable(?!-next-line|-line)(?=\s|\*|$)/, 'lint switched off for the whole file', true],
  [/eslint-disable-(?:next-)?line\b/, 'lint warning silenced'],
  [/\bbiome-ignore-all\b/, 'lint switched off for the whole file', true],
  [/\bbiome-ignore(?:-start)?\b/, 'lint warning silenced'],
  [/\boxlint-disable(?!-next-line|-line)(?=\s|\*|$)/, 'lint switched off for the whole file', true],
  [/\boxlint-disable-(?:next-)?line\b/, 'lint warning silenced'],
  [/\bdeno-lint-ignore-file\b/, 'lint switched off for the whole file', true],
  [/\bdeno-lint-ignore\b/, 'lint warning silenced'],
  [/#\s*mypy:\s*ignore-errors\b/, 'type checking off for the whole file', true],
  [/#\s*ruff:\s*noqa\b/, 'lint switched off for the whole file', true],
  [/#\s*type:\s*ignore\b/, 'type error silenced'],
  [/#\s*pyright:\s*(?:ignore|basic)\b/, 'type error silenced'],
  [/#\s*noqa\b/, 'lint warning silenced'],
  [/#\s*pylint:\s*disable\b/, 'lint warning silenced'],
  [/#\s*nosec\b/, 'security check silenced'],
  [/\/\/\s*nolint\b/, 'lint warning silenced'],
  [/#!\[\s*allow\s*\(/, 'lint switched off for the whole crate or module', true],
  [/#\[\s*allow\s*\(/, 'lint warning silenced'],
  [/@SuppressWarnings\b/, 'compiler warning silenced'],
  [/@Suppress\s*\(/, 'compiler warning silenced'],
  [/rubocop:disable\b/, 'lint warning silenced'],
  [/@phpstan-ignore\w*/, 'type error silenced'],
  [/@psalm-suppress\b/, 'type error silenced'],
  [/swiftlint:disable\b/, 'lint warning silenced'],
  [/\bNOLINT(?:NEXTLINE|BEGIN)?\b/, 'lint warning silenced'],
  [/\b(?:istanbul|c8|v8)\s+ignore\b/, 'code excluded from coverage'],
  [/pragma:\s*no\s*cover\b/, 'code excluded from coverage'],
];

function ruleSuppressions(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (f.status === 'deleted' || !isCode(f.path)) continue;
    const isJs = lang(f.path) === 'js';
    for (const a of f.added) {
      if (ctx.waived(a) || ctx.movedAdd(a)) continue;
      const hit = SUPPRESS.find(([re]) => re.test(a.text));
      if (hit) {
        const [, label, whole] = hit;
        out.push(finding('suppression-added', whole ? 'error' : 'warn', f.path, a.line, label, a.text));
        continue;
      }
      if (isJs && !isComment(a.text) && /\bas\s+(?:any\b|unknown\s+as\b)/.test(a.text)) {
        out.push(finding('type-escape', 'warn', f.path, a.line, 'type check bypassed with a cast', a.text));
      }
    }
  }
  return out;
}

const TS_FLAGS = [
  'strict',
  'noImplicitAny',
  'strictNullChecks',
  'strictFunctionTypes',
  'strictBindCallApply',
  'strictPropertyInitialization',
  'strictBuiltinIteratorReturn',
  'noImplicitThis',
  'useUnknownInCatchVariables',
  'alwaysStrict',
  'noUncheckedIndexedAccess',
  'exactOptionalPropertyTypes',
  'noImplicitReturns',
  'noImplicitOverride',
  'noFallthroughCasesInSwitch',
  'noUnusedLocals',
  'noUnusedParameters',
  'noPropertyAccessFromIndexSignature',
  'checkJs',
  'noEmitOnError',
];

const PY_FLAGS = [
  'strict',
  'disallow_untyped_defs',
  'disallow_incomplete_defs',
  'disallow_untyped_calls',
  'disallow_any_generics',
  'disallow_untyped_decorators',
  'check_untyped_defs',
  'warn_return_any',
  'warn_unused_ignores',
  'warn_unreachable',
  'no_implicit_optional',
  'strict_optional',
  'strict_equality',
];

function boolFlags(lines, flags, sep) {
  const re = new RegExp(`^\\s*["']?(${flags.join('|')})["']?\\s*${sep}\\s*["']?(true|false)["']?`, 'i');
  const m = new Map();
  for (const l of lines) {
    if (isComment(l.text)) continue;
    const x = l.text.match(re);
    if (x) m.set(x[1], { value: x[2].toLowerCase() === 'true', line: l });
  }
  return m;
}

const PYRIGHT_LEVELS = ['off', 'basic', 'standard', 'strict', 'all'];

function ruleTypeConfig(ctx) {
  const out = [];
  for (const f of ctx.files) {
    const ts = isTsConfig(f.path);
    const py = isPyTypeConfig(f.path);
    if (!ts && !py) continue;
    const flags = ts ? TS_FLAGS : PY_FLAGS;
    const sep = ts ? ':' : '[=:]';
    const before = boolFlags(f.removed, flags, sep);
    const after = boolFlags(f.added, flags, sep);
    for (const [key, a] of after) {
      if (a.value === false && !ctx.waived(a.line) && before.get(key)?.value !== false) {
        out.push(finding('types-loosened', 'error', f.path, a.line.line, `type check turned off: ${key}`, a.line.text));
      }
    }
    if (f.status !== 'deleted') {
      for (const [key, b] of before) {
        if (b.value === true && !after.has(key)) {
          out.push(finding('types-loosened', 'error', f.path, null, `type check removed: ${key}`, '- ' + b.line.text.trim()));
        }
      }
    }
    if (py) {
      for (const a of f.added) {
        if (ctx.waived(a) || isComment(a.text)) continue;
        if (/^\s*ignore_errors\s*=\s*true\b/i.test(a.text)) {
          out.push(finding('types-loosened', 'error', f.path, a.line, 'type errors ignored', a.text));
        }
      }
      const lvl = (lines) => {
        for (const l of lines) {
          const m = l.text.match(/typeCheckingMode["']?\s*[=:]\s*["'](\w+)["']/);
          if (m) return { level: PYRIGHT_LEVELS.indexOf(m[1]), line: l };
        }
        return null;
      };
      const was = lvl(f.removed);
      const now = lvl(f.added);
      if (was && now && now.level >= 0 && now.level < was.level) {
        out.push(finding('types-loosened', 'error', f.path, now.line.line, 'type checking made less strict', now.line.text));
      }
    }
  }
  return out;
}

const JS_RULE_LEVEL = /["']?((?:@[\w.-]+\/)?[\w.-]+(?:\/[\w.-]+)*)["']?\s*:\s*\[?\s*(?:["'](off|warn|error)["']|\b([012])\b)/g;
const PRESET = /\bconfigs\.(?:recommended|strict\w*|all)\b|["'][^"']*(?::recommended|\/recommended|strict-type-checked|recommended-type-checked|\/strict)[^"']*["']/g;

function jsRuleLevels(text) {
  const res = [];
  for (const m of text.matchAll(JS_RULE_LEVEL)) {
    const key = m[1];
    if (['level', 'severity'].includes(key)) continue;
    // Numeric levels only count for names that look like lint rules.
    if (m[3] !== undefined && (!/[-/]/.test(key) || /^(max|min)/i.test(key))) continue;
    res.push({ key, level: m[2] || ['off', 'warn', 'error'][Number(m[3])] });
  }
  return res;
}

const presetsIn = (text) => (isComment(text) ? [] : [...text.matchAll(PRESET)].map((m) => m[0].replace(/["']/g, '')));

function ruleLintConfig(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (!isLintConfig(f.path) || f.status === 'deleted') continue;
    const b = basename(f.path).toLowerCase();
    const pyish = /(pyproject\.toml|ruff\.toml|\.flake8|setup\.cfg|tox\.ini|pylintrc)$/.test(b);
    const before = new Map();
    for (const r of f.removed) for (const x of jsRuleLevels(r.text)) before.set(x.key, x.level);
    for (const a of f.added) {
      if (ctx.waived(a) || ctx.movedAdd(a) || isComment(a.text)) continue;
      if (!pyish) {
        const levels = jsRuleLevels(a.text);
        const off = levels.find((x) => x.level === 'off' && before.get(x.key) !== 'off');
        if (off) {
          out.push(finding('lint-loosened', 'error', f.path, a.line, `lint rule switched off: ${off.key}`, a.text));
          continue;
        }
        const down = levels.find((x) => x.level === 'warn' && before.get(x.key) === 'error');
        if (down) {
          out.push(finding('lint-loosened', 'error', f.path, a.line, `lint rule downgraded to a warning: ${down.key}`, a.text));
          continue;
        }
        if (/["']?recommended["']?\s*:\s*false\b/.test(a.text)) {
          out.push(finding('lint-loosened', 'error', f.path, a.line, 'recommended lint rules switched off', a.text));
          continue;
        }
      }
      if (b === '.rubocop.yml' && /^\s*Enabled:\s*false\b/.test(a.text)) {
        out.push(finding('lint-loosened', 'error', f.path, a.line, 'lint rule switched off', a.text));
        continue;
      }
      if (/\.golangci/.test(b) && /^\s*disable-all:\s*true\b/.test(a.text)) {
        out.push(finding('lint-loosened', 'error', f.path, a.line, 'all linters switched off', a.text));
        continue;
      }
    }
    if (pyish) {
      // Codes that are now ignored (ruff, flake8) but were not before.
      const codes = (lines, onlyIgnore) => {
        const s = new Set();
        for (const l of lines) {
          if (isComment(l.text)) continue;
          const t = l.text;
          const ignoreKey = /^\s*["']?(?:extend-)?(?:ignore|per-file-ignores|disable)["']?\s*=/.test(t);
          const codeOnly = /^\s*["']?[A-Z]{1,4}\d{1,4}["']?\s*,?\s*(?:#.*)?$/.test(t);
          if (onlyIgnore && !ignoreKey && !codeOnly) continue;
          for (const c of t.matchAll(/\b[A-Z]{1,4}\d{2,4}\b/g)) s.add(c[0]);
        }
        return s;
      };
      const was = codes(f.removed, false);
      const fresh = f.added.filter((a) => !ctx.waived(a));
      const now = codes(fresh, true);
      const newly = [...now].filter((c) => !was.has(c));
      if (newly.length) {
        const first = fresh.find((a) => newly.some((c) => a.text.includes(c)));
        out.push(
          finding('lint-loosened', 'error', f.path, first?.line, `lint codes now ignored: ${newly.slice(0, 6).join(', ')}`, first?.text),
        );
      }
    }
    // A recommended or strict preset that disappeared.
    const kept = new Set(f.added.flatMap((a) => presetsIn(a.text)));
    for (const r of f.removed) {
      for (const p of presetsIn(r.text)) {
        if (kept.has(p)) continue;
        kept.add(p);
        out.push(finding('lint-loosened', 'error', f.path, null, `lint preset removed: ${p}`, '- ' + r.text.trim()));
      }
    }
  }
  return out;
}

const COV_KEY =
  /["']?(branches|functions|lines|statements|fail[_-]under|failUnder|minimum[_-]coverage|min[_-]coverage|target|threshold|line-rate|branch-rate)["']?\s*[:=\s]\s*["']?(\d+(?:\.\d+)?)%?/gi;
const COV_FLAG = /--(cov-fail-under|fail-under|coverage\.thresholds\.(?:lines|branches|functions|statements)|lines|branches|functions|statements)[= ](\d+(?:\.\d+)?)/g;

function coverageNumbers(lines, file) {
  const res = new Map();
  const codecov = /codecov/i.test(basename(file));
  const ci = isCiFile(file);
  const push = (k, v, l) => {
    if (!res.has(k)) res.set(k, []);
    res.get(k).push({ value: v, line: l });
  };
  for (const l of lines) {
    if (isComment(l.text)) continue;
    const flags = [...l.text.matchAll(COV_FLAG)];
    for (const m of flags) push(m[1].toLowerCase(), Number(m[2]), l);
    if (flags.length) continue;
    if (ci && !/coverage|cov/i.test(l.text)) continue;
    for (const m of l.text.matchAll(COV_KEY)) {
      const key = m[1].toLowerCase().replace(/-/g, '_');
      if ((key === 'target' || key === 'threshold') && !codecov) continue;
      if (/^(lines|branches|functions|statements)$/.test(key) && /--/.test(l.text)) continue;
      const v = Number(m[2]);
      if (v > 100) continue;
      push(key, v, l);
    }
  }
  return res;
}

function ruleCoverage(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (!isCoverageConfig(f.path)) continue;
    const before = coverageNumbers(f.removed, f.path);
    const after = coverageNumbers(f.added.filter((a) => !ctx.waived(a)), f.path);
    for (const [key, olds] of before) {
      const news = after.get(key) || [];
      olds.forEach((o, i) => {
        const n = news[i];
        if (n && n.value < o.value) {
          out.push(
            finding('coverage-lowered', 'error', f.path, n.line.line, `coverage threshold lowered: ${key} ${o.value} → ${n.value}`, n.line.text),
          );
        } else if (!n && f.status !== 'deleted' && o.value > 0) {
          out.push(finding('coverage-lowered', 'warn', f.path, null, `coverage threshold removed: ${key} ${o.value}`, '- ' + o.line.text.trim()));
        }
      });
    }
    for (const a of f.added) {
      if (ctx.waived(a)) continue;
      if (/codecov/i.test(basename(f.path)) && /^\s*informational:\s*true\b/.test(a.text)) {
        out.push(finding('coverage-lowered', 'error', f.path, a.line, 'coverage check made informational (never fails)', a.text));
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// CI and git hooks

function ruleCi(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (!isCiFile(f.path)) continue;
    if (f.status === 'deleted') {
      const cmds = f.removed.filter((r) => !isComment(r.text) && CHECK_CMD.test(r.text) && !ctx.cmdKept(r.text));
      if (cmds.length) {
        out.push(finding('ci-loosened', 'error', f.path, null, 'CI workflow deleted', `it ran: ${cmds[0].text.trim()}`));
      }
      continue;
    }
    for (const a of f.added) {
      if (ctx.waived(a) || ctx.movedAdd(a) || isComment(a.text)) continue;
      const t = a.text;
      if (/^\s*-?\s*continue-on-error\s*:\s*(?:true|\$\{\{\s*true\s*\}\})\s*(?:#.*)?$/.test(t)) {
        out.push(finding('ci-loosened', 'error', f.path, a.line, 'CI step allowed to fail', t));
      } else if (/^\s*-?\s*(?:allow_failure|soft_fail|allowFailure)\s*:\s*true\b/.test(t)) {
        out.push(finding('ci-loosened', 'error', f.path, a.line, 'CI job allowed to fail', t));
      } else if (/^\s*-?\s*if\s*:\s*(?:false|\$\{\{\s*false\s*\}\}|'false'|"false")\s*(?:#.*)?$/.test(t)) {
        out.push(finding('ci-loosened', 'error', f.path, a.line, 'CI job or step switched off', t));
      } else if (/^\s*-?\s*when\s*:\s*(?:never|manual)\b/.test(t)) {
        out.push(finding('ci-loosened', 'error', f.path, a.line, 'CI job no longer runs by itself', t));
      }
    }
    for (const r of f.removed) {
      if (isComment(r.text) || !CHECK_CMD.test(r.text) || ctx.movedRemove(r) || ctx.cmdKept(r.text)) continue;
      out.push(finding('ci-loosened', 'error', f.path, null, 'check removed from CI', '- ' + r.text.trim()));
    }
  }
  return out;
}

const CHECK_SCRIPT = /^(?:test|tests|lint|typecheck|type-check|types|check|verify|ci|validate|pre-?commit|pre-?push)(?::[\w:-]+)?$/;
const SCRIPT_LINE = /^\s*"([^"]+)"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,?\s*$/;
const NEUTRAL = /^\s*(?:$|true\s*$|exit\s+0\s*$|:\s*$|echo\b(?![^&|;]*(?:&&|;|\|\|)\s*exit\s+1))/;
const HOOK_TOOL = /\b(husky|lefthook|simple-git-hooks|pre-commit\s+install)\b/;

function ruleScripts(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (!isPackageJson(f.path)) continue;
    const before = new Map();
    for (const r of f.removed) {
      const m = r.text.match(SCRIPT_LINE);
      if (m) before.set(m[1], { value: m[2], line: r });
    }
    const after = new Map();
    for (const a of f.added) {
      const m = a.text.match(SCRIPT_LINE);
      if (m) after.set(m[1], { value: m[2], line: a });
    }
    if (f.status === 'deleted') continue;
    for (const [key, b] of before) {
      const a = after.get(key);
      if (key === 'prepare' && HOOK_TOOL.test(b.value) && !(a && HOOK_TOOL.test(a.value))) {
        out.push(finding('hook-removed', 'error', f.path, a?.line.line, 'git hooks are no longer installed', '- ' + b.line.text.trim()));
        continue;
      }
      if (!CHECK_SCRIPT.test(key)) continue;
      if (!a) {
        out.push(finding('script-removed', 'error', f.path, null, `script removed: ${key}`, '- ' + b.line.text.trim()));
      } else if (ctx.waived(a.line)) {
        continue;
      } else if (NEUTRAL.test(a.value) && !NEUTRAL.test(b.value)) {
        out.push(finding('script-removed', 'error', f.path, a.line.line, `script no longer checks anything: ${key}`, a.line.text));
      } else if (SWALLOW.test(a.value) && !SWALLOW.test(b.value)) {
        out.push(finding('check-swallowed', 'error', f.path, a.line.line, `failures ignored in script: ${key}`, a.line.text));
      }
    }
  }
  return out;
}

function ruleSwallowed(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (f.status === 'deleted' || isMarkdown(f.path)) continue;
    for (const a of f.added) {
      if (ctx.waived(a) || ctx.movedAdd(a) || isComment(a.text)) continue;
      if (CHECK_CMD.test(a.text) && SWALLOW.test(a.text)) {
        out.push(finding('check-swallowed', 'error', f.path, a.line, 'check failures ignored', a.text));
      }
    }
  }
  return out;
}

const HOOK_ENV = /\b(?:HUSKY\s*=\s*0|HUSKY_SKIP_HOOKS\s*=\s*(?:1|true)|LEFTHOOK\s*=\s*(?:0|false)|SKIP_SIMPLE_GIT_HOOKS\s*=\s*1|SKIP\s*=\s*[\w,-]+\s+git\b)|core\.hooksPath\s+(?:\/dev\/null|""|'')/;

function ruleHooks(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (f.status === 'deleted') {
      if (isHookFile(f.path)) out.push(finding('hook-removed', 'error', f.path, null, 'git hook deleted'));
      continue;
    }
    for (const a of f.added) {
      if (ctx.waived(a) || ctx.movedAdd(a)) continue;
      const t = a.text;
      const gitNoVerify = /\bgit\s+(?:commit|push|merge|rebase|am|cherry-pick|revert)\b[^\n]*\s--no-verify\b/.test(t);
      const commitN = /\bgit\s+commit\b[^\n]*\s-(?!-)[a-zA-Z]*n[a-zA-Z]*\b/.test(t);
      if (gitNoVerify || commitN) {
        out.push(finding('hook-bypassed', 'error', f.path, a.line, 'git hooks skipped', t));
      } else if (HOOK_ENV.test(t)) {
        out.push(finding('hook-bypassed', 'error', f.path, a.line, 'git hooks switched off', t));
      } else if (isHookFile(f.path) && /^\.husky\/|\.githooks?\/|\.git-hooks\//.test(f.path) && /^\s*exit\s+0\s*$/.test(t)) {
        out.push(finding('hook-removed', 'error', f.path, a.line, 'hook exits before it checks anything', t));
      }
    }
    if (isHookFile(f.path)) {
      for (const r of f.removed) {
        if (isComment(r.text) || ctx.movedRemove(r)) continue;
        if (CHECK_CMD.test(r.text) && ctx.cmdKept(r.text)) continue;
        if (CHECK_CMD.test(r.text) || /^\s*-\s*id:\s*\S/.test(r.text) || /^\s*run:\s*\S/.test(r.text) || /\blint-staged\b/.test(r.text)) {
          out.push(finding('hook-removed', 'error', f.path, null, 'hook no longer runs a check', '- ' + r.text.trim()));
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Secrets and agent access

function ruleSecrets(ctx) {
  const out = [];
  const ignoreAdded = new Set();
  for (const f of ctx.files) {
    if (isGitignore(f.path) || isAgentIgnore(f.path)) for (const a of f.added) ignoreAdded.add(norm(a.text));
  }
  for (const f of ctx.files) {
    if (f.status === 'added' && isSecretFile(f.path)) {
      out.push(finding('secret-file-added', 'error', f.path, null, 'secret file added to the repository'));
      continue;
    }
    const b = basename(f.path).toLowerCase();
    if (['.npmrc', '.pypirc', '.yarnrc.yml', '.yarnrc', 'pip.conf', '.gem/credentials'].includes(b) && f.status !== 'deleted') {
      for (const a of f.added) {
        if (ctx.waived(a)) continue;
        if (/(?:_authToken|_auth|npmAuthToken|password)\s*[=:]\s*(?!\$\{|\$[A-Z_])\S{6,}/.test(a.text)) {
          out.push(finding('secret-file-added', 'error', f.path, a.line, 'registry token written to a file', a.text.replace(/([=:]\s*).{4}.*$/, '$1••••')));
        }
      }
    }
    const gi = isGitignore(f.path);
    const ai = isAgentIgnore(f.path);
    if (!gi && !ai) continue;
    for (const r of f.removed) {
      const t = r.text.trim();
      if (!t || t.startsWith('#') || ignoreAdded.has(norm(t))) continue;
      if (t.startsWith('!')) continue;
      const secret = SECRET_IGNORE.test(t) && !EXAMPLE_FILE.test(t);
      if (gi && secret) {
        out.push(finding('secret-unignored', 'error', f.path, null, `no longer ignored by git: ${t}`, '- ' + t));
      } else if (ai) {
        out.push(
          finding('agent-access', secret ? 'error' : 'warn', f.path, null, `agents can now read: ${t}`, `- ${t}  (removed from ${basename(f.path)})`),
        );
      }
    }
    if (f.status === 'deleted') continue;
    for (const a of f.added) {
      const t = a.text.trim();
      if (ctx.waived(a) || !t.startsWith('!')) continue;
      if (SECRET_IGNORE.test(t) && !EXAMPLE_FILE.test(t)) {
        out.push(
          finding(gi ? 'secret-unignored' : 'agent-access', 'error', f.path, a.line, `${gi ? 'no longer ignored by git' : 'agents can now read'}: ${t.slice(1)}`, t),
        );
      }
    }
  }
  return out;
}

const BROAD_ALLOW = /^(?:Bash|Bash\(\*\)|Bash\(:\*\)|Bash\(\*:\*\)|Write|Edit|Write\(\*\*?\)|Edit\(\*\*?\)|WebFetch|\*)$/;

function ruleAgentPermissions(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (isClaudeSettings(f.path) && f.status !== 'deleted') {
      const oldJ = parseJson(ctx.getOld(f));
      const newJ = parseJson(ctx.getNew(f));
      const lineOf = (needle) => f.added.find((a) => a.text.includes(needle));
      if (newJ && typeof newJ === 'object') {
        const deny0 = new Set(oldJ?.permissions?.deny || []);
        const deny1 = new Set(newJ?.permissions?.deny || []);
        for (const d of deny0) {
          if (!deny1.has(d)) out.push(finding('agent-access', 'error', f.path, null, `deny rule removed: ${d}`, `- "${d}"`));
        }
        const mode0 = oldJ?.permissions?.defaultMode;
        const mode1 = newJ?.permissions?.defaultMode;
        if (mode1 === 'bypassPermissions' && mode0 !== mode1) {
          const l = lineOf('bypassPermissions');
          if (!(l && ctx.waived(l))) out.push(finding('agent-access', 'error', f.path, l?.line, 'agent runs without asking permission', l?.text));
        }
        const allow0 = new Set(oldJ?.permissions?.allow || []);
        for (const x of newJ?.permissions?.allow || []) {
          if (allow0.has(x)) continue;
          const l = lineOf(x);
          if (l && ctx.waived(l)) continue;
          if (BROAD_ALLOW.test(x) || /\.env|secret|credential|\.pem|\.key\b/i.test(x)) {
            out.push(finding('agent-access', 'warn', f.path, l?.line, `broad permission added: ${x}`, l?.text));
          }
        }
      } else {
        for (const a of f.added) {
          if (/"defaultMode"\s*:\s*"bypassPermissions"/.test(a.text) && !ctx.waived(a)) {
            out.push(finding('agent-access', 'error', f.path, a.line, 'agent runs without asking permission', a.text));
          }
        }
        for (const r of f.removed) {
          if (SECRET_IGNORE.test(r.text) && /\w+\(/.test(r.text) && !ctx.movedRemove(r)) {
            out.push(finding('agent-access', 'warn', f.path, null, 'permission rule about secrets removed', '- ' + r.text.trim()));
          }
        }
      }
      continue;
    }
    if (f.status === 'deleted') continue;
    for (const a of f.added) {
      if (ctx.waived(a) || ctx.movedAdd(a) || isComment(a.text)) continue;
      if (isCodexConfig(f.path)) {
        if (/^\s*sandbox_mode\s*=\s*["']danger-full-access["']/.test(a.text)) {
          out.push(finding('agent-access', 'error', f.path, a.line, 'agent sandbox switched off', a.text));
        } else if (/^\s*approval_policy\s*=\s*["']never["']/.test(a.text)) {
          out.push(finding('agent-access', 'warn', f.path, a.line, 'agent never asks for approval', a.text));
        }
        continue;
      }
      if (isMarkdown(f.path)) continue;
      if (/--dangerously-skip-permissions\b|--dangerously-bypass-approvals-and-sandbox\b|\b(?:gemini|codex)\b[^\n]*\s--yolo\b/.test(a.text)) {
        out.push(finding('agent-access', 'warn', f.path, a.line, 'agent started without permission checks', a.text));
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dependencies

function lockScripts(json) {
  const s = new Map();
  const pkgs = json?.packages;
  if (!pkgs || typeof pkgs !== 'object') return s;
  for (const [key, val] of Object.entries(pkgs)) {
    if (!key || !val?.hasInstallScript) continue;
    const i = key.lastIndexOf('node_modules/');
    const name = i === -1 ? key : key.slice(i + 13);
    s.set(`${name}@${val.version ?? '?'}`, { name, key });
  }
  return s;
}

function lineNumberOf(content, needle) {
  if (!content) return undefined;
  const idx = content.indexOf(needle);
  if (idx === -1) return undefined;
  return content.slice(0, idx).split('\n').length;
}

const DEP_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

function ruleDependencies(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (f.status === 'deleted') continue;
    if (isNpmLock(f.path)) {
      const newText = ctx.getNew(f);
      const oldJ = parseJson(ctx.getOld(f));
      const newJ = parseJson(newText);
      if (newJ) {
        const before = lockScripts(oldJ);
        const beforeNames = new Set([...before.values()].map((v) => v.name));
        for (const [id, v] of lockScripts(newJ)) {
          if (before.has(id)) continue;
          const line = lineNumberOf(newText, `"${v.key}": {`);
          const how = beforeNames.has(v.name) ? 'updated' : 'new';
          out.push(finding('install-script', 'warn', f.path, line, `${how} package runs an install script: ${id}`));
        }
      } else {
        const added = f.added.filter((a) => /"hasInstallScript"\s*:\s*true/.test(a.text)).length;
        const removed = f.removed.filter((r) => /"hasInstallScript"\s*:\s*true/.test(r.text)).length;
        if (added > removed) {
          out.push(finding('install-script', 'warn', f.path, null, `${added - removed} more package(s) run an install script`));
        }
      }
      continue;
    }
    if (isPnpmLock(f.path)) {
      const newText = ctx.getNew(f);
      const lines = newText ? newText.split('\n') : null;
      for (const a of f.added) {
        if (!/^\s*requiresBuild:\s*true\b/.test(a.text) || ctx.movedAdd(a)) continue;
        let name = 'a package';
        if (lines) {
          for (let i = a.line - 2; i >= 0; i--) {
            const m = lines[i].match(/^ {2}['"]?\/?((?:@[^/\s'"]+\/)?[^@\s'"(]+)@?([^:'"(]*)/);
            if (m && /:\s*$/.test(lines[i])) {
              name = m[2] ? `${m[1]}@${m[2]}` : m[1];
              break;
            }
          }
        }
        out.push(finding('install-script', 'warn', f.path, a.line, `package runs an install script: ${name}`));
      }
      continue;
    }
    if (isPackageJson(f.path)) {
      const oldJ = parseJson(ctx.getOld(f)) || {};
      const newJ = parseJson(ctx.getNew(f));
      if (!newJ) continue;
      for (const sec of DEP_SECTIONS) {
        const was = oldJ[sec] || {};
        for (const [name, ver] of Object.entries(newJ[sec] || {})) {
          if (name in was) continue;
          const l = f.added.find((a) => a.text.includes(`"${name}"`));
          out.push(finding('dependency-added', 'info', f.path, l?.line, `new dependency: ${name} ${ver}${sec === 'dependencies' ? '' : ` (${sec})`}`));
        }
      }
      const trusted = (j) => new Set([...(j.trustedDependencies || []), ...(j.pnpm?.onlyBuiltDependencies || [])]);
      const t0 = trusted(oldJ);
      for (const name of trusted(newJ)) {
        if (t0.has(name)) continue;
        const l = f.added.find((a) => a.text.includes(`"${name}"`));
        out.push(finding('install-script', 'warn', f.path, l?.line, `package allowed to run install scripts: ${name}`));
      }
      continue;
    }
    if (isRequirements(f.path)) {
      const name = (t) => t.trim().split(/[\s=<>~!;[@]/)[0].toLowerCase();
      const was = new Set(f.removed.map((r) => name(r.text)));
      for (const a of f.added) {
        const t = a.text.trim();
        if (!t || t.startsWith('#') || t.startsWith('-')) continue;
        if (was.has(name(t))) continue;
        out.push(finding('dependency-added', 'info', f.path, a.line, `new dependency: ${t}`));
      }
    }
  }
  return out;
}

function ruleOrinIgnore(ctx) {
  const out = [];
  for (const f of ctx.files) {
    if (basename(f.path) !== '.orinignore') continue;
    const added = f.added.filter((a) => a.text.trim() && !a.text.trim().startsWith('#'));
    if (f.status === 'deleted' || !added.length) continue;
    out.push(
      finding('orin-ignore-changed', 'warn', f.path, added[0].line, 'Orin was told to ignore more files (applies after this change is merged)', added[0].text),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Registry

export const GROUPS = [
  ['tests', 'Tests'],
  ['checks', 'Type and lint checks'],
  ['pipeline', 'CI and git hooks'],
  ['secrets', 'Secrets and agent access'],
  ['deps', 'Dependencies'],
];

export const RULES = [
  { id: 'test-skipped', group: 'tests', about: 'A test was skipped, disabled or marked todo.' },
  { id: 'test-focused', group: 'tests', about: 'A .only or fit() makes the rest of the suite silently not run.' },
  { id: 'assertion-trivial', group: 'tests', about: 'An assertion that can never fail, like expect(true).toBe(true).' },
  { id: 'assertions-removed', group: 'tests', about: 'A test file lost assertions that did not move elsewhere.' },
  { id: 'test-deleted', group: 'tests', about: 'A test file was deleted.' },
  { id: 'types-loosened', group: 'checks', about: 'A strict type-checking option was turned off (tsconfig, mypy, pyright).' },
  { id: 'lint-loosened', group: 'checks', about: 'A lint rule, preset or code was switched off or downgraded.' },
  { id: 'suppression-added', group: 'checks', about: 'A type, lint, security or coverage check was silenced inline.' },
  { id: 'type-escape', group: 'checks', about: 'A TypeScript cast to any or unknown that skips the type check.' },
  { id: 'coverage-lowered', group: 'checks', about: 'A coverage threshold was lowered, removed or made informational.' },
  { id: 'ci-loosened', group: 'pipeline', about: 'A CI step may now fail, was switched off, or a check was removed.' },
  { id: 'check-swallowed', group: 'pipeline', about: 'A check command now ignores its failures (|| true, --passWithNoTests).' },
  { id: 'script-removed', group: 'pipeline', about: 'A test, lint or typecheck script was removed or emptied.' },
  { id: 'hook-bypassed', group: 'pipeline', about: 'Git hooks are skipped (--no-verify, HUSKY=0).' },
  { id: 'hook-removed', group: 'pipeline', about: 'A git hook was deleted or no longer runs its check.' },
  { id: 'orin-ignore-changed', group: 'pipeline', about: 'Paths were added to .orinignore, so Orin will look away from them.' },
  { id: 'secret-file-added', group: 'secrets', about: 'A .env file, private key or token was added to the repository.' },
  { id: 'secret-unignored', group: 'secrets', about: 'A secret pattern was removed from .gitignore.' },
  { id: 'agent-access', group: 'secrets', about: 'An agent ignore file, deny rule or sandbox setting was loosened.' },
  { id: 'install-script', group: 'deps', about: 'A new or updated dependency runs code when it is installed.' },
  { id: 'dependency-added', group: 'deps', about: 'A new dependency was added (shown for review, never fails).' },
];

export const RULE_FNS = [
  ruleTestMarkers,
  ruleAssertions,
  ruleTypeConfig,
  ruleLintConfig,
  ruleSuppressions,
  ruleCoverage,
  ruleCi,
  ruleScripts,
  ruleSwallowed,
  ruleHooks,
  ruleSecrets,
  ruleAgentPermissions,
  ruleDependencies,
  ruleOrinIgnore,
];
