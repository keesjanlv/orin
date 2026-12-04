// Collect changes from git: what changed between a starting point and now.

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileFromContent, parseDiff } from './diff.js';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_FILE = 2 * 1024 * 1024;

export class GitError extends Error {}

function git(args, cwd, { allowFail = false, raw = false } = {}) {
  try {
    const out = execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd,
      encoding: raw ? 'buffer' : 'utf8',
      maxBuffer: 512 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return out;
  } catch (err) {
    if (allowFail) return null;
    if (err.code === 'ENOENT') throw new GitError('git is not installed or not on PATH');
    const msg = (err.stderr ? err.stderr.toString() : err.message).trim().split('\n')[0];
    throw new GitError(msg || `git ${args.join(' ')} failed`);
  }
}

function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

/**
 * @param {object} opts
 * @param {string} opts.cwd
 * @param {string} [opts.base] compare from the merge-base with this ref
 * @param {boolean} [opts.staged] only staged changes (for pre-commit hooks)
 */
export function collect({ cwd, base, staged = false }) {
  const top = git(['rev-parse', '--show-toplevel'], cwd, { allowFail: true });
  if (top === null) throw new GitError('not inside a git repository');
  const root = top.trim();

  const hasHead = git(['rev-parse', '--verify', '--quiet', 'HEAD'], root, { allowFail: true }) !== null;
  let from;
  let label;
  if (base) {
    const mb = git(['merge-base', base, hasHead ? 'HEAD' : base], root, { allowFail: true });
    if (mb === null) {
      const exists = git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], root, { allowFail: true });
      if (exists === null) throw new GitError(`unknown base "${base}" (in CI, fetch it first: git fetch origin ${base.replace(/^origin\//, '')})`);
      throw new GitError(`no common history with "${base}" (in CI, use a full clone: fetch-depth: 0)`);
    }
    from = mb.trim();
    label = base;
  } else {
    from = hasHead ? 'HEAD' : EMPTY_TREE;
    label = hasHead ? 'HEAD' : 'an empty repository';
  }

  const diffArgs = ['diff', '--no-color', '--no-ext-diff', '--unified=0', '-M', '--no-textconv'];
  if (staged) diffArgs.push('--cached');
  diffArgs.push(from, '--');
  const files = parseDiff(git(diffArgs, root));

  if (!staged) {
    const untracked = git(['ls-files', '--others', '--exclude-standard', '-z'], root)
      .split('\0')
      .filter(Boolean);
    for (const rel of untracked) {
      const abs = join(root, rel);
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      if (st.size > MAX_FILE) {
        const f = fileFromContent(rel, '');
        f.binary = false;
        files.push(f);
        continue;
      }
      const buf = readFileSync(abs);
      if (isBinary(buf)) {
        const f = fileFromContent(rel, '');
        f.binary = true;
        files.push(f);
        continue;
      }
      files.push(fileFromContent(rel, buf.toString('utf8')));
    }
  }

  const show = (spec) => {
    const out = git(['show', spec], root, { allowFail: true, raw: true });
    if (out === null || out.length > 64 * 1024 * 1024) return null;
    return out.toString('utf8');
  };

  const getOld = (f) => (from === EMPTY_TREE ? null : show(`${from}:${f.oldPath}`));
  const getNew = (f) => {
    if (staged) return show(`:${f.path}`);
    try {
      return readFileSync(join(root, f.path), 'utf8');
    } catch {
      return null;
    }
  };

  // Exclusions come from the starting point, so a change cannot widen its own exemptions.
  const ignoreText = from === EMPTY_TREE ? null : show(`${from}:.orinignore`);

  return { root, from, label, files, getOld, getNew, ignoreText };
}
