// Turn findings into calm, readable terminal output (or JSON).

import { EXPLAIN } from './explain.js';
import { GROUPS, RULES } from './rules.js';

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
      lines.push(`  ${icon[x.severity]} ${x.message}  ${c.dim(where)}  ${c.dim(c.cyan(x.rule))}`);
      if (x.snippet) lines.push(`      ${c.dim(x.snippet)}`);
    }
  }

  lines.push('');
  const { error, warn, info } = result.summary;
  if (error) {
    const extra = [warn && `${warn} to review`, info && plural(info, 'note')].filter(Boolean).join(', ');
    lines.push(`${c.red('✕')} ${c.bold(plural(error, 'guardrail') + ' loosened')}${extra ? c.dim(', ' + extra) : ''}`);
    lines.push(c.dim(error === 1 ? '  Undo it, or add an orin-ok comment if it is on purpose.' : '  Undo them, or add an orin-ok comment on a line that is on purpose.'));
    lines.push(c.dim(`  Why it matters: orin explain ${result.findings.find((x) => x.severity === 'error').rule}`));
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

const SARIF_LEVEL = { error: 'error', warn: 'warning', info: 'note' };
const DEFAULT_LEVEL = { 'dependency-added': 'note', 'type-escape': 'warning', 'install-script': 'warning', 'orin-ignore-changed': 'warning' };

/** SARIF 2.1.0, for GitHub code scanning and other viewers. */
export function formatSarif(result, { version }) {
  const ruleIndex = new Map(RULES.map((r, i) => [r.id, i]));
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'orin',
            version,
            semanticVersion: version,
            informationUri: 'https://getorin.dev',
            rules: RULES.map((r) => ({
              id: r.id,
              name: r.id.replace(/(^|-)(\w)/g, (_, __, ch) => ch.toUpperCase()),
              shortDescription: { text: r.about },
              fullDescription: { text: EXPLAIN[r.id].why },
              help: { text: `${EXPLAIN[r.id].why}\n\nWhat to do: ${EXPLAIN[r.id].fix}`, markdown: `${EXPLAIN[r.id].why}\n\n**What to do:** ${EXPLAIN[r.id].fix}` },
              helpUri: `https://github.com/keesjanlv/orin#what-it-checks`,
              defaultConfiguration: { level: DEFAULT_LEVEL[r.id] || 'error' },
              properties: { tags: ['guardrails', r.group] },
            })),
          },
        },
        results: result.findings.map((x) => ({
          ruleId: x.rule,
          ruleIndex: ruleIndex.get(x.rule),
          level: SARIF_LEVEL[x.severity],
          message: { text: x.snippet ? `${x.message}: ${x.snippet}` : x.message },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: x.file.split('/').map(encodeURIComponent).join('/') },
                region: { startLine: x.line || 1 },
              },
            },
          ],
        })),
      },
    ],
  };
  return JSON.stringify(sarif, null, 2) + '\n';
}

export function formatExplain(id, color) {
  const c = colors(color);
  const rule = RULES.find((r) => r.id === id);
  const e = EXPLAIN[id];
  const group = GROUPS.find(([g]) => g === rule.group)[1];
  return [
    `${c.bold(rule.id)}  ${c.dim(group)}`,
    rule.about,
    '',
    c.bold('Why it matters'),
    `  ${e.why}`,
    '',
    c.bold('What to do instead'),
    `  ${e.fix}`,
    '',
    c.dim('On purpose? Add an orin-ok comment on that line, with the reason.'),
    '',
  ].join('\n');
}
