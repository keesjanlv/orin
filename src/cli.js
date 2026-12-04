// Command line entry: parse arguments, collect changes, print the report.

import { readFileSync } from 'node:fs';
import { check, globToRegExp, parseIgnoreFile } from './check.js';
import { parseDiff } from './diff.js';
import { collect, GitError } from './git.js';
import { colors, formatExplain, formatJson, formatSarif, formatText } from './report.js';
import { GROUPS, RULES } from './rules.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const VERSION = pkg.version;

const HELP = `orin ${VERSION}
Catch the guardrails an AI coding agent quietly loosened.

Usage
  orin                     check uncommitted changes (staged, unstaged, new files)
  orin --base main         check everything since this branch left main
  orin --staged            check only staged changes (for a pre-commit hook)
  git diff | orin --stdin  check any unified diff
  orin rules               list every rule
  orin explain <rule>      why a rule matters and what to do instead

Options
  -b, --base <ref>         compare from the merge-base with <ref>
      --staged             only look at staged changes
      --stdin              read a unified diff from standard input
      --json               machine-readable output
      --sarif              SARIF 2.1.0 output for GitHub code scanning
      --strict             also fail on findings marked "to review"
      --ignore <rules>     skip rules, comma separated (see: orin rules)
      --exclude <glob>     skip paths, repeatable (also read from .orinignore)
      --claude-hook        run as a Claude Code Stop hook (see README)
      --no-color           plain output
  -v, --version            print the version
  -h, --help               show this help

Mark a line that is loosened on purpose with an "orin-ok" comment.
Exit code: 0 clean, 1 guardrails loosened, 2 usage or git error.
More: https://getorin.dev`;

export function parseArgs(argv) {
  const o = { ignore: [], exclude: [], color: undefined };
  const rest = [...argv];
  const need = (flag) => {
    const v = rest.shift();
    if (v === undefined || (v.startsWith('-') && v !== '-')) throw new UsageError(`${flag} needs a value`);
    return v;
  };
  while (rest.length) {
    const a = rest.shift();
    const eq = a.indexOf('=');
    if (a.startsWith('--') && eq !== -1) {
      rest.unshift(a.slice(eq + 1));
      rest.unshift(a.slice(0, eq));
      continue;
    }
    switch (a) {
      case '-h':
      case '--help':
        o.help = true;
        break;
      case '-v':
      case '--version':
        o.version = true;
        break;
      case '-b':
      case '--base':
        o.base = need(a);
        break;
      case '--staged':
      case '--cached':
        o.staged = true;
        break;
      case '-':
      case '--stdin':
        o.stdin = true;
        break;
      case '--json':
        o.json = true;
        break;
      case '--sarif':
        o.sarif = true;
        break;
      case '--strict':
        o.strict = true;
        break;
      case '--ignore':
        o.ignore.push(...need(a).split(',').map((s) => s.trim()).filter(Boolean));
        break;
      case '--exclude':
        o.exclude.push(need(a));
        break;
      case '--claude-hook':
        o.claudeHook = true;
        break;
      case '--no-color':
        o.color = false;
        break;
      case '--color':
        o.color = true;
        break;
      case 'check':
        break;
      case 'rules':
        o.listRules = true;
        break;
      case 'explain':
        o.explain = true;
        if (rest.length && !rest[0].startsWith('-')) o.explainRule = rest.shift();
        break;
      default:
        throw new UsageError(`unknown option: ${a}`);
    }
  }
  if (o.staged && o.base) throw new UsageError('use either --staged or --base, not both');
  if (o.json && o.sarif) throw new UsageError('use either --json or --sarif, not both');
  if (o.stdin && (o.staged || o.base)) throw new UsageError('--stdin cannot be combined with --staged or --base');
  const known = new Set(RULES.map((r) => r.id));
  for (const r of o.ignore) if (!known.has(r)) throw new UsageError(`unknown rule: ${r} (see: orin rules)`);
  if (o.explainRule && !known.has(o.explainRule)) throw new UsageError(`unknown rule: ${o.explainRule} (see: orin rules)`);
  return o;
}

class UsageError extends Error {}

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function useColor(o, stream) {
  if (o.color !== undefined) return o.color;
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream.isTTY);
}

function listRules(color) {
  const c = colors(color);
  const lines = [];
  for (const [g, title] of GROUPS) {
    lines.push(c.bold(title));
    for (const r of RULES.filter((x) => x.group === g)) lines.push(`  ${r.id.padEnd(20)} ${c.dim(r.about)}`);
    lines.push('');
  }
  return lines.join('\n');
}

function githubAnnotations(result) {
  const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const escProp = (s) => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
  const level = { error: 'error', warn: 'warning', info: 'notice' };
  return result.findings
    .map((x) => `::${level[x.severity]} file=${escProp(x.file)}${x.line ? `,line=${x.line}` : ''},title=${escProp('orin ' + x.rule)}::${esc(x.message)}`)
    .join('\n');
}

/**
 * @returns {Promise<number>} exit code
 */
export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr, env: process.env, cwd: process.cwd() }) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (err) {
    io.stderr.write(`orin: ${err.message}\nRun "orin --help" for usage.\n`);
    return 2;
  }
  if (o.help) {
    io.stdout.write(HELP + '\n');
    return 0;
  }
  if (o.version) {
    io.stdout.write(VERSION + '\n');
    return 0;
  }
  if (o.explain && o.explainRule) {
    io.stdout.write(formatExplain(o.explainRule, useColor(o, io.stdout)));
    return 0;
  }
  if (o.listRules || o.explain) {
    io.stdout.write(listRules(useColor(o, io.stdout)));
    if (o.explain) io.stdout.write('Run "orin explain <rule>" for one of the rules above.\n');
    return 0;
  }

  let cwd = io.cwd;
  if (o.claudeHook) {
    let input = {};
    try {
      input = JSON.parse(readStdin() || '{}');
    } catch {
      input = {};
    }
    // Ask once. If Claude is already continuing because of this hook, let it stop.
    if (input.stop_hook_active) return 0;
    if (typeof input.cwd === 'string' && input.cwd) cwd = input.cwd;
  }

  const env = io.env || {};
  if (!o.base && !o.staged && !o.stdin && !o.claudeHook && env.GITHUB_BASE_REF) o.base = `origin/${env.GITHUB_BASE_REF}`;

  let files;
  let label;
  let getOld;
  let getNew;
  let ignoreText = null;
  try {
    if (o.stdin) {
      files = parseDiff(readStdin());
      label = 'the given diff';
      try {
        ignoreText = readFileSync(`${cwd}/.orinignore`, 'utf8');
      } catch {
        ignoreText = null;
      }
    } else {
      const c = collect({ cwd, base: o.base, staged: o.staged });
      ({ files, label, getOld, getNew, ignoreText } = c);
    }
  } catch (err) {
    if (err instanceof GitError) {
      if (o.claudeHook) return 0; // never block an agent outside a git repo
      io.stderr.write(`orin: ${err.message}\n`);
      return 2;
    }
    throw err;
  }

  const exclude = [...parseIgnoreFile(ignoreText), ...o.exclude.map(globToRegExp)];
  const result = check(files, { getOld, getNew, ignoreRules: o.ignore, exclude });
  const fails = result.summary.error > 0 || (o.strict && result.summary.warn > 0);

  if (o.claudeHook) {
    if (!fails) return 0;
    io.stderr.write(
      'Orin found guardrails loosened in your changes. Undo them and fix the real cause. ' +
        'If one is truly intended, add an "orin-ok" comment on that line and tell the user why.\n\n' +
        formatText(result, { label, color: false, version: VERSION }),
    );
    return 2;
  }

  if (o.sarif) {
    io.stdout.write(formatSarif(result, { version: VERSION }));
  } else if (o.json) {
    io.stdout.write(formatJson(result, { label, version: VERSION }));
  } else {
    io.stdout.write(formatText(result, { label, color: useColor(o, io.stdout), version: VERSION }));
    if (env.GITHUB_ACTIONS === 'true' && result.findings.length) io.stdout.write(githubAnnotations(result) + '\n');
  }
  return fails ? 1 : 0;
}
