// Turn findings into calm, readable terminal output (or JSON).

import { GROUPS } from './rules.js';

export function colors(enabled) {
  const wrap = (open, close) => (s) => (enabled ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    yellow: wrap(33, 39),
    cyan: wrap(36, 39),
    green: wrap(32, 39),
    magenta: wrap(35, 39),
  };
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export function formatText(result, { label, color = false, version = '' }) {
  const c = colors(color);
  const icon = { error: c.red('✕'), warn: c.yellow('!'), info: c.cyan('·') };
  const lines = [];
  lines.push(`${c.magenta(c.bold('orin'))} ${c.dim(`${version ? `v${version} · ` : ''}${plural(result.files, 'changed file')} since ${label}`)}`);

  for (const [g, title] of GROUPS) {
    const items = result.findings.filter((x) => x.group === g);
    if (!items.length) continue;
    lines.push('');
    lines.push(c.bold(title));
    for (const x of items) {
      const where = x.line ? `${x.file}:${x.line}` : x.file;
      lines.push(`  ${icon[x.severity]} ${x.message}  ${c.dim(where)}`);
      if (x.snippet) lines.push(`      ${c.dim(x.snippet)}`);
    }
  }

  lines.push('');
  const { error, warn, info } = result.summary;
  if (error) {
    const extra = [warn && `${warn} to review`, info && plural(info, 'note')].filter(Boolean).join(', ');
    lines.push(`${c.red('✕')} ${c.bold(plural(error, 'guardrail') + ' loosened')}${extra ? c.dim(', ' + extra) : ''}`);
    lines.push(c.dim('  Undo them, or add an orin-ok comment on a line that is on purpose.'));
  } else if (warn) {
    lines.push(`${c.yellow('!')} ${c.bold(`${warn} to review`)}${c.dim(`, nothing loosened${info ? ', ' + plural(info, 'note') : ''}`)}`);
  } else {
    lines.push(`${c.green('✓')} ${c.bold('No loosened guardrails')}${info ? c.dim(`, ${plural(info, 'note')}`) : ''}`);
  }
  if (result.waived) lines.push(c.dim(`  ${plural(result.waived, 'line')} waved through with orin-ok`));
  return lines.join('\n') + '\n';
}

export function formatJson(result, { label, version }) {
  return (
    JSON.stringify(
      {
        orin: version,
        since: label,
        files: result.files,
        summary: result.summary,
        waived: result.waived,
        findings: result.findings.map(({ rule, severity, group, file, line, message, snippet }) => ({
          rule,
          severity,
          group,
          file,
          line: line ?? null,
          message,
          snippet: snippet ?? null,
        })),
      },
      null,
      2,
    ) + '\n'
  );
}
