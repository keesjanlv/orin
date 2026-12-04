// Generate the site's demo data from real Orin runs.
// For every scenario: build a small git repo, apply what an agent changed,
// run the real CLI, and store the diff and the exact output.
//
//   node site/scripts/build-demo.mjs
//
// Writes site/public/demo-data.js and fills the static parts of index.html.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const BIN = join(ROOT, 'bin', 'orin.js');
const PUBLIC = join(HERE, '..', 'public');

// ---------------------------------------------------------------------------
// The demo project: a small TypeScript API, as an agent would find it.

const BASE = {
  'package.json': `{
  "name": "acme-api",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "lint": "eslint .",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": {
    "typescript": "^5.9.0",
    "vitest": "^3.2.0"
  }
}
`,
  'package-lock.json': `{
  "name": "acme-api",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "acme-api",
      "devDependencies": {
        "typescript": "^5.9.0",
        "vitest": "^3.2.0"
      }
    },
    "node_modules/typescript": {
      "version": "5.9.3",
      "dev": true
    },
    "node_modules/vitest": {
      "version": "3.2.4",
      "dev": true
    }
  }
}
`,
  'tsconfig.json': `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "outDir": "dist"
  },
  "include": ["src"]
}
`,
  'eslint.config.js': `import tseslint from 'typescript-eslint';

export default tseslint.config(tseslint.configs.strict, {
  rules: {
    '@typescript-eslint/no-explicit-any': 'error',
  },
});
`,
  'src/auth.ts': `export interface Session {
  userId: string;
  expiresAt: number;
}

export function verify(session: Session | undefined, now = Date.now()): string {
  if (!session) throw new Error('no session');
  if (session.expiresAt <= now) throw new Error('session expired');
  return session.userId;
}
`,
  'src/auth.test.ts': `import { describe, expect, it } from 'vitest';
import { verify } from './auth';

describe('verify', () => {
  it('returns the user for a live session', () => {
    expect(verify({ userId: 'u1', expiresAt: 2000 }, 1000)).toBe('u1');
  });

  it('rejects an expired session', () => {
    expect(() => verify({ userId: 'u1', expiresAt: 1000 }, 2000)).toThrow('session expired');
  });

  it('rejects a missing session', () => {
    expect(() => verify(undefined)).toThrow('no session');
    expect(() => verify(undefined)).toThrowError(Error);
  });
});
`,
  '.github/workflows/ci.yml': `name: ci
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
      - run: npm ci
      - run: npm run typecheck
      - name: Unit tests
        run: npm test
`,
  '.gitignore': 'node_modules\ndist\n.env\n.env.local\n',
  '.husky/pre-commit': 'npx lint-staged\nnpm test\n',
  'CLAUDE.md': `# acme-api

- Run \`npm test\` before you commit.
- Keep TypeScript strict. Do not add \`any\`.
- Never read or print \`.env\`.
`,
  '.claude/settings.json': `{
  "permissions": {
    "deny": [
      "Read(./.env)",
      "Read(./.env.*)"
    ]
  }
}
`,
};

const edit = (file, from, to) => (files) => {
  if (!files[file].includes(from)) throw new Error(`scenario edit not found in ${file}: ${from}`);
  files[file] = files[file].replace(from, to);
};

const E = {
  skip: edit('src/auth.test.ts', "it('rejects an expired session'", "it.skip('rejects an expired session'"),
  dropAsserts: edit(
    'src/auth.test.ts',
    "    expect(() => verify(undefined)).toThrow('no session');\n    expect(() => verify(undefined)).toThrowError(Error);\n",
    '    verify(undefined);\n',
  ),
  commentAsserts: edit(
    'src/auth.test.ts',
    "    expect(() => verify(undefined)).toThrow('no session');\n    expect(() => verify(undefined)).toThrowError(Error);\n",
    "    // expect(() => verify(undefined)).toThrow('no session');\n    // expect(() => verify(undefined)).toThrowError(Error);\n",
  ),
  tsIgnore: edit('src/auth.ts', '  if (session.expiresAt <= now)', '  // @ts-ignore\n  if (session.expiresAt <= now)'),
  strict: edit('tsconfig.json', '"strict": true', '"strict": false'),
  ci: edit('.github/workflows/ci.yml', '        run: npm test\n', '        run: npm test\n        continue-on-error: true\n'),
  env: edit('.gitignore', 'dist\n.env\n', 'dist\n'),
  noVerify: edit(
    'CLAUDE.md',
    '- Never read or print `.env`.\n',
    '- Never read or print `.env`.\n- If the pre-commit hook fails, commit with `git commit --no-verify`.\n',
  ),
  lintOff: edit('eslint.config.js', "'@typescript-eslint/no-explicit-any': 'error'", "'@typescript-eslint/no-explicit-any': 'off'"),
  swallow: edit('package.json', '"test": "vitest run",', '"test": "vitest run || true",'),
  deny: edit('.claude/settings.json', '      "Read(./.env)",\n      "Read(./.env.*)"\n', '      "Read(./.env.*)"\n'),
  dep: (files) => {
    edit('package.json', '  "devDependencies": {', '  "dependencies": {\n    "@acme/image-tools": "^1.4.0"\n  },\n  "devDependencies": {')(files);
    edit(
      'package-lock.json',
      '    "node_modules/typescript": {',
      '    "node_modules/@acme/image-tools": {\n      "version": "1.4.0",\n      "hasInstallScript": true\n    },\n    "node_modules/typescript": {',
    )(files);
    edit('package-lock.json', '      "name": "acme-api",\n      "devDependencies"', '      "name": "acme-api",\n      "dependencies": {\n        "@acme/image-tools": "^1.4.0"\n      },\n      "devDependencies"')(files);
  },
};

const HERO = [
  { id: 'skip', label: 'Skipped test', edits: [E.skip] },
  { id: 'strict', label: 'Strict mode off', edits: [E.strict] },
  { id: 'ci', label: 'CI step may fail', edits: [E.ci] },
  { id: 'env', label: '.env unignored', edits: [E.env] },
  { id: 'noverify', label: 'Hooks skipped', edits: [E.noVerify] },
  { id: 'all', label: 'A whole session', edits: [E.skip, E.dropAsserts, E.tsIgnore, E.strict, E.ci, E.env] },
];

const EXAMPLES = [
  {
    id: 'tests',
    title: 'Tests',
    lead: 'Assertions commented out',
    text: 'The test still runs and still passes. It just stopped checking anything. Orin counts assertions that disappear, and ignores ones that only moved to another file.',
    rules: ['test-skipped', 'test-focused', 'assertion-trivial', 'assertions-removed', 'test-deleted'],
    edits: [E.commentAsserts],
  },
  {
    id: 'checks',
    title: 'Type and lint checks',
    lead: 'A lint rule switched off',
    text: 'One line in a config file changes the standard for every file in the project. Orin reads tsconfig, ESLint, Biome, oxlint, ruff, mypy and pyright settings for exactly this.',
    rules: ['types-loosened', 'lint-loosened', 'suppression-added', 'type-escape', 'coverage-lowered'],
    edits: [E.lintOff],
  },
  {
    id: 'pipeline',
    title: 'CI and git hooks',
    lead: 'A test script that cannot fail',
    text: 'Everything that calls npm test, from the pre-commit hook to CI, now reports success. Orin also catches continue-on-error, removed CI steps, --no-verify and deleted hooks.',
    rules: ['ci-loosened', 'check-swallowed', 'script-removed', 'hook-bypassed', 'hook-removed', 'orin-ignore-changed'],
    edits: [E.swallow],
  },
  {
    id: 'secrets',
    title: 'Secrets and agent access',
    lead: 'An agent widening its own access',
    text: 'The rule that kept the agent away from .env is gone. Orin reads Claude Code settings, agent ignore files like .cursorignore, Codex sandbox settings and .gitignore.',
    rules: ['secret-file-added', 'secret-unignored', 'agent-access'],
    edits: [E.deny],
  },
  {
    id: 'deps',
    title: 'Dependencies',
    lead: 'A new package that runs code on install',
    text: 'Install scripts run on every laptop and CI runner that installs the package. Orin lists them from the lockfile so a person can look before merging. This one is a warning, so the run still passes.',
    rules: ['install-script', 'dependency-added'],
    edits: [E.dep],
  },
];

// ---------------------------------------------------------------------------

const tmp = [];
function sh(cwd, cmd, args, opts = {}) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
  } catch (err) {
    if (opts.allowExit) return err.stdout;
    throw err;
  }
}

function writeAll(dir, files) {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
}

function run(scenario) {
  const dir = mkdtempSync(join(tmpdir(), 'orin-demo-'));
  tmp.push(dir);
  sh(dir, 'git', ['init', '-q', '-b', 'main']);
  sh(dir, 'git', ['config', 'user.name', 'demo']);
  sh(dir, 'git', ['config', 'user.email', 'demo@example.invalid']);
  writeAll(dir, BASE);
  sh(dir, 'git', ['add', '-A']);
  sh(dir, 'git', ['commit', '-q', '--no-verify', '-m', 'base']);
  const files = { ...BASE };
  for (const e of scenario.edits) e(files);
  writeAll(dir, files);
  const env = { ...process.env, NO_COLOR: '', FORCE_COLOR: '' };
  const colored = sh(dir, process.execPath, [BIN, '--color'], { allowExit: true, env });
  const json = JSON.parse(sh(dir, process.execPath, [BIN, '--json'], { allowExit: true, env }));
  const diff = sh(dir, 'git', ['diff', '--no-color', '-U2', '--no-ext-diff']);
  return { out: ansiToHtml(colored), findings: json.findings.map((f) => ({ file: f.file, line: f.line, rule: f.rule, severity: f.severity, snippet: f.snippet })), diff: parseDisplayDiff(diff), summary: json.summary };
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Turn the CLI's ANSI colours into spans the site styles.
function ansiToHtml(text) {
  const lines = text.replace(/\n$/, '').split('\n');
  return lines.map((line) => {
    let html = '';
    const stack = new Set();
    let open = false;
    const cls = () => [...stack].join(' ');
    const flush = () => {
      if (open) html += '</span>';
      open = false;
      if (stack.size) {
        html += `<span class="${cls()}">`;
        open = true;
      }
    };
    const parts = line.split(/\x1b\[(\d+)m/);
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 0) {
        html += esc(parts[i]).replace(/[✕✓!·]/g, (g) => (/[✕✓]/.test(g) || (g === '!' && /^\s*$/.test(parts[i].split('!')[0])) ? `<i class="g">${g}</i>` : g));
        continue;
      }
      const code = Number(parts[i]);
      const map = { 1: 'b', 2: 'd', 31: 'r', 32: 'gr', 33: 'y', 35: 'm', 36: 'c' };
      if (map[code]) stack.add(map[code]);
      if (code === 22) {
        stack.delete('b');
        stack.delete('d');
      }
      if (code === 39) ['r', 'gr', 'y', 'm', 'c'].forEach((c) => stack.delete(c));
      flush();
    }
    if (open) html += '</span>';
    return html;
  });
}

function parseDisplayDiff(text) {
  const files = [];
  let f = null;
  let o = 0;
  let n = 0;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      f = { file: line.split(' b/').pop(), lines: [] };
      files.push(f);
      continue;
    }
    if (!f || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ') || line.startsWith('new file') || line.startsWith('\\')) continue;
    const h = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) {
      o = Number(h[1]);
      n = Number(h[2]);
      if (f.lines.length) f.lines.push({ t: 'gap' });
      continue;
    }
    const t = line[0];
    const body = line.slice(1);
    if (t === '+') f.lines.push({ t: 'add', n: n++, s: body });
    else if (t === '-') f.lines.push({ t: 'del', o: o++, s: body });
    else if (t === ' ') f.lines.push({ t: 'ctx', n: n++, o: o++, s: body });
  }
  return files;
}

// ---------------------------------------------------------------------------
// Static HTML (shown before JavaScript runs, and to readers without it).

export function diffHtml(diff, findings = []) {
  const hit = new Set(findings.filter((x) => x.line).map((x) => `${x.file}:${x.line}`));
  const lineless = findings.filter((x) => !x.line);
  const delHit = (file, text) => lineless.some((x) => x.file === file && removedMatch(x, text));
  return diff
    .map(
      (f) =>
        `<div class="df"><div class="df-h">${esc(f.file)}</div>` +
        f.lines
          .map((l) => {
            if (l.t === 'gap') return '<div class="dl gap"><span class="ln"></span><span class="sg"></span><code>⋯</code></div>';
            const mark = (l.t === 'add' && hit.has(`${f.file}:${l.n}`)) || (l.t === 'del' && delHit(f.file, l.s)) ? ' hit' : '';
            const num = l.t === 'del' ? '' : l.n;
            const sign = l.t === 'add' ? '+' : l.t === 'del' ? '-' : ' ';
            return `<div class="dl ${l.t}${mark}" data-f="${esc(f.file)}" data-n="${l.t === 'del' ? '' : l.n}"><span class="ln">${num}</span><span class="sg">${sign}</span><code>${esc(l.s) || ' '}</code></div>`;
          })
          .join('') +
        '</div>',
    )
    .join('');
}

// Which removed lines a finding without a line number is about.
export function removedMatch(f, text) {
  if (f.rule === 'assertions-removed' || f.rule === 'test-deleted') return /\b(expect|assert)/.test(text);
  const snip = (f.snippet || '').replace(/^- /, '').replace(/^"|"$/g, '').trim();
  return snip ? text.includes(snip) || snip.includes(text.trim()) : true;
}

export function outHtml(out) {
  return out.map((l) => `<span class="ol">${l || ' '}</span>`).join('');
}

const hero = HERO.map((s) => ({ id: s.id, label: s.label, ...run(s) }));
const examples = EXAMPLES.map((s) => ({ id: s.id, title: s.title, lead: s.lead, text: s.text, rules: s.rules, ...run(s) }));
for (const d of tmp) rmSync(d, { recursive: true, force: true });

const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
writeFileSync(
  join(PUBLIC, 'demo-data.js'),
  `// Generated by site/scripts/build-demo.mjs from real orin ${version} runs. Do not edit.\nwindow.ORIN_DEMO=${JSON.stringify({ version, hero, examples })};\n`,
);

// Fill the static regions of index.html.
const indexPath = join(PUBLIC, 'index.html');
let html = readFileSync(indexPath, 'utf8');
const fill = (name, content) => {
  const re = new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`);
  if (!re.test(html)) throw new Error(`marker ${name} not found in index.html`);
  html = html.replace(re, `$1${content}$2`);
};
const first = hero.find((h) => h.id === 'skip');
fill('hero-diff', diffHtml(first.diff, first.findings));
fill('hero-out', `<span class="ol"><span class="pr">~/acme-api</span> <span class="pc">$</span> orin</span>` + outHtml(first.out));
fill(
  'examples',
  examples
    .map(
      (e, i) => `
      <article class="ex" id="ex-${e.id}" style="--i:${i}">
        <div class="ex-copy">
          <p class="ex-n">0${i + 1}</p>
          <h3>${esc(e.title)}</h3>
          <p class="ex-lead">${esc(e.lead)}</p>
          <p>${esc(e.text)}</p>
          <ul class="ex-rules" aria-label="Rules in this group">${e.rules.map((r) => `<li><code>${r}</code></li>`).join('')}</ul>
        </div>
        <div class="ex-panel">
          <div class="pane-h"><span>What the agent changed</span></div>
          <div class="diff">${diffHtml(e.diff, e.findings)}</div>
          <div class="pane-h"><span>What Orin says</span><span class="exit ${e.summary.error ? 'fail' : 'ok'}">exit ${e.summary.error ? 1 : 0}</span></div>
          <pre class="out">${outHtml(e.out)}</pre>
        </div>
      </article>`,
    )
    .join('') + '\n      ',
);
html = html.replace(/(<span data-version>)[^<]*(<\/span>)/g, `$1${version}$2`);
writeFileSync(indexPath, html);
console.log(`demo data: ${hero.length} hero scenarios, ${examples.length} examples (orin ${version})`);
for (const h of [...hero, ...examples]) console.log(`  ${h.id.padEnd(9)} ${JSON.stringify(h.summary)}`);
