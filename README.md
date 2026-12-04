# Orin

**Hold the line.** Orin catches the guardrails your AI coding agent quietly loosened.

Coding agents are good at making checks pass. Sometimes they do it by making the
check weaker instead of fixing the code: a test gets `.skip`, an assertion
disappears, `strict` turns `false`, a CI step gets `continue-on-error`, a commit
goes through with `--no-verify`, `.env` falls out of `.gitignore`. Each change is
one line in a large diff, and easy to miss in review.

Orin reads the diff and points at exactly those lines. One command, no setup,
any language.

```
$ npx github:keesjanlv/orin

orin v0.2.0 · 5 changed files since HEAD

Tests
  ✕ test skipped  src/auth.test.ts:9  test-skipped
      it.skip('rejects an expired session', () => {
  ✕ 2 assertions removed  src/auth.test.ts  assertions-removed
      - expect(() => verify(undefined)).toThrow('no session');

Type and lint checks
  ✕ type check turned off: strict  tsconfig.json:5  types-loosened
      "strict": false,
  ! TypeScript error silenced  src/auth.ts:8  suppression-added
      // @ts-ignore

CI and git hooks
  ✕ CI step allowed to fail  .github/workflows/ci.yml:13  ci-loosened
      continue-on-error: true

Secrets and agent access
  ✕ no longer ignored by git: .env  .gitignore  secret-unignored
      - .env

✕ 5 guardrails loosened, 1 to review
  Undo them, or add an orin-ok comment on a line that is on purpose.
  Why it matters: orin explain test-skipped
```

- Works offline. No account, no API key, no telemetry, no network calls.
- Zero dependencies. Plain Node.js (18.17 or newer) and git.
- Deterministic: the same diff always gives the same answer. No AI in the loop.

## Install

Run it once, without installing:

```sh
npx github:keesjanlv/orin
```

Or install the `orin` command globally:

```sh
npm install -g github:keesjanlv/orin
```

Or add it to a project, pinned to a release:

```sh
npm install --save-dev github:keesjanlv/orin#v0.2.0
```

Orin is distributed through GitHub, not the npm registry.

## Use it

```sh
orin                  # uncommitted changes: staged, unstaged and new files
orin --base main      # everything since this branch left main
orin --staged         # only what is staged (for a pre-commit hook)
git diff | orin --stdin
orin rules            # list every rule
orin explain ci-loosened   # why a rule matters, and what to do instead
```

Exit code `0` means nothing was loosened, `1` means at least one guardrail was,
and `2` means a usage or git problem. `--json` gives machine-readable output,
`--sarif` gives SARIF 2.1.0 for GitHub code scanning. `--strict` also fails on
findings marked "to review".

Every finding ends with its rule id. `orin explain <rule>` says why that rule
exists and what to do instead of loosening the guardrail.

### After an agent session

Run `orin` before you commit what the agent wrote. It looks at everything that
changed since your last commit, including new files.

### As a Claude Code hook

Let the agent check itself before it says it is done. Install Orin globally,
then add this to `.claude/settings.json`:

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "command", "command": "orin --claude-hook" }] }
    ]
  }
}
```

When Claude tries to stop with a loosened guardrail in the working tree, Orin
blocks once and tells Claude what it found. Claude can then undo the shortcut,
or explain why it is intended and mark the line with `orin-ok`. Orin never
blocks twice in a row, so it cannot trap the session in a loop. Add
`--base main` to the command to check the whole branch instead of uncommitted
changes.

### In CI on every pull request

```yaml
# .github/workflows/orin.yml
name: orin
on: pull_request
jobs:
  orin:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npx -y github:keesjanlv/orin#v0.2.0
```

Inside a GitHub pull request Orin compares with the base branch automatically
and adds the findings as annotations on the diff.

To see findings in GitHub code scanning as well (free for public repositories),
write SARIF and upload it:

```yaml
    permissions:
      contents: read
      security-events: write
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - run: npx -y github:keesjanlv/orin#v0.2.0 --sarif > orin.sarif
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: orin.sarif
```

The upload step runs even when Orin fails the job, so the findings always
reach code scanning. On other CI systems, pass
`--base origin/main` (or your default branch) and make sure the clone has
history.

### As a pre-commit hook

With Orin as a dev dependency, add `npx orin --staged` to your hook, for
example in `.husky/pre-commit`.

## What it checks

| Group | Rule | Catches |
|---|---|---|
| Tests | `test-skipped` | `.skip`, `xit`, `test.todo`, `@pytest.mark.skip`, `t.Skip`, `#[ignore]`, `@Disabled` and more |
| | `test-focused` | `.only` and `fit()`, which silently stop the rest of the suite |
| | `assertion-trivial` | assertions that can never fail, like `expect(true).toBe(true)` |
| | `assertions-removed` | a test file that lost assertions which did not move elsewhere (commenting out counts) |
| | `test-deleted` | a deleted test file |
| Type and lint checks | `types-loosened` | `strict`, `noImplicitAny` and friends turned off in tsconfig; mypy and pyright made less strict |
| | `lint-loosened` | ESLint, Biome or oxlint rules set to `off` or downgraded, presets removed, ruff codes ignored |
| | `suppression-added` | `@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `# type: ignore`, `# noqa`, `//nolint`, `#[allow]`, `istanbul ignore` and more |
| | `type-escape` | `as any` and `as unknown as` casts in TypeScript |
| | `coverage-lowered` | coverage thresholds lowered or removed, `--cov-fail-under` reduced, Codecov made informational |
| CI and git hooks | `ci-loosened` | `continue-on-error: true`, `allow_failure`, `if: false`, a test or lint step removed, a workflow deleted |
| | `check-swallowed` | `npm test \|\| true`, `--passWithNoTests`, `--exit-zero` |
| | `script-removed` | `test`, `lint` or `typecheck` scripts removed or replaced with `echo` |
| | `hook-bypassed` | `git commit --no-verify`, `HUSKY=0`, hooks path set to nowhere (also in agent instructions) |
| | `hook-removed` | git hooks deleted, emptied or no longer running their check |
| | `orin-ignore-changed` | new paths added to `.orinignore` |
| Secrets and agent access | `secret-file-added` | `.env`, private keys, `.tfvars` or a registry token added to the repository |
| | `secret-unignored` | a secret pattern removed from `.gitignore` |
| | `agent-access` | entries removed from `.cursorignore`, `.aiexclude` and similar; Claude Code deny rules removed or permission prompts bypassed; Codex sandbox switched off |
| Dependencies | `install-script` | a new or updated package that runs an install script (npm and pnpm lockfiles) |
| | `dependency-added` | a new dependency, shown as a note that never fails |

Findings marked `✕` fail the run. Findings marked `!` are worth a look but do
not fail unless you pass `--strict`. Notes (`·`) never fail.

## When a change is on purpose

Sometimes loosening a guardrail is the right call. Add an `orin-ok` comment on
that line, ideally with the reason:

```ts
// @ts-expect-error orin-ok: upstream types are wrong, see #142
```

Orin counts these and shows the total, so waved-through lines stay visible.
To skip a rule entirely, use `--ignore rule-id`. To skip paths (fixtures,
generated code), list them in a `.orinignore` file with gitignore-style
patterns, or pass `--exclude`.

`.orinignore` is read from the starting point of the comparison (your last
commit, or the base branch), not from the working tree. A change cannot widen
its own exemptions: new entries only apply after they have been reviewed and
merged.

## What it does not do

Orin reads diffs with carefully chosen patterns. It does not run your tests or
understand your program. It can miss a clever workaround, and it will sometimes
flag a change that was fine. Treat it as a flashlight for review, not as proof
that a change is safe. It is also not a secret scanner; use a dedicated tool
such as gitleaks for that.

## Development

```sh
git clone https://github.com/keesjanlv/orin
cd orin
npm test
```

The rules live in `src/rules.js`, their explanations in `src/explain.js`. Every
rule has tests in `test/rules.test.js`. Ideas for new rules and false-positive
reports are welcome as issues.

The website lives in `site/`. Its demos are generated from real runs:
`node site/scripts/build-demo.mjs` builds small git repositories, applies what
an agent might change, runs Orin and writes the exact output into the page.

## License

MIT. Made by [Arcturian Studios](https://arcturianstudios.com). Website:
[getorin.dev](https://getorin.dev).
