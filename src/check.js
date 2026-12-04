// Run every rule over a set of changed files and return sorted findings.

import { GROUPS, RULES, RULE_FNS, checkCommands, isComment, norm } from './rules.js';

const WAIVE = /\borin-ok\b/i;
const SEVERITY_ORDER = { error: 0, warn: 1, info: 2 };

/** Turn a gitignore-style pattern into a RegExp over repo-relative paths. */
export function globToRegExp(pattern) {
  let p = pattern.trim();
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.slice(0, -1);
  const anchored = p.startsWith('/') || p.includes('/');
  if (p.startsWith('/')) p = p.slice(1);
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') {
      if (p[i + 1] === '*') {
        re += '.*';
        i++;
        if (p[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const prefix = anchored ? '^' : '(?:^|/)';
  return new RegExp(`${prefix}${re}(?:/.*)?$`);
}

export function parseIgnoreFile(text) {
  if (!text) return [];
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map(globToRegExp);
}

/**
 * @param {Array<object>} files parsed diff files
 * @param {object} [opts]
 * @param {(f: object) => (string|null)} [opts.getOld] old file content
 * @param {(f: object) => (string|null)} [opts.getNew] new file content
 * @param {string[]} [opts.ignoreRules] rule ids to skip
 * @param {RegExp[]} [opts.exclude] paths to skip
 */
export function check(files, opts = {}) {
  const exclude = opts.exclude || [];
  const ignored = new Set(opts.ignoreRules || []);
  const kept = files.filter((f) => !f.binary && !exclude.some((re) => re.test(f.path) || re.test(f.oldPath)));

  const addedPool = new Map();
  const removedPool = new Map();
  const addedCmds = new Set();
  let waivedLines = 0;
  for (const f of kept) {
    for (const a of f.added) {
      const k = norm(a.text);
      if (k) addedPool.set(k, (addedPool.get(k) || 0) + 1);
      if (!isComment(a.text)) for (const c of checkCommands(a.text)) addedCmds.add(c);
    }
    for (const r of f.removed) {
      const k = norm(r.text);
      if (k) removedPool.set(k, (removedPool.get(k) || 0) + 1);
    }
  }
  for (const f of kept) {
    for (const a of f.added) {
      if (WAIVE.test(a.text) && !removedPool.has(norm(a.text))) waivedLines++;
    }
  }

  const ctx = {
    files: kept,
    addedPool,
    removedPool,
    waived: (l) => WAIVE.test(l.text),
    movedAdd: (l) => removedPool.has(norm(l.text)),
    movedRemove: (l) => addedPool.has(norm(l.text)),
    cmdKept: (text) => {
      const cmds = checkCommands(text);
      return cmds.length > 0 && cmds.every((c) => addedCmds.has(c));
    },
    getOld: (f) => (opts.getOld && f.status !== 'added' ? safe(() => opts.getOld(f)) : null),
    getNew: (f) => (opts.getNew && f.status !== 'deleted' ? safe(() => opts.getNew(f)) : null),
  };

  let findings = [];
  for (const fn of RULE_FNS) findings.push(...fn(ctx));
  findings = findings.filter((x) => !ignored.has(x.rule));

  // One finding per line (or per file and message when there is no line).
  const seen = new Set();
  findings = findings.filter((x) => {
    const key = x.line ? `${x.file}:${x.line}` : `${x.file}::${x.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const groupOf = Object.fromEntries(RULES.map((r) => [r.id, r.group]));
  const groupIdx = Object.fromEntries(GROUPS.map(([g], i) => [g, i]));
  for (const x of findings) x.group = groupOf[x.rule];
  findings.sort(
    (a, b) =>
      groupIdx[a.group] - groupIdx[b.group] ||
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      a.file.localeCompare(b.file) ||
      (a.line ?? Infinity) - (b.line ?? Infinity),
  );

  const summary = { error: 0, warn: 0, info: 0 };
  for (const x of findings) summary[x.severity]++;
  return { files: kept.length, findings, summary, waived: waivedLines };
}

function safe(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}
