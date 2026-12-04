// Why each rule exists, and what to do instead. Shown by `orin explain <rule>`.

export const EXPLAIN = {
  'test-skipped': {
    why: 'A skipped test still shows up as a passing suite. The behaviour it covered is now unchecked, and nothing reminds anyone to turn it back on.',
    fix: 'Fix the code or the test so it passes. If the test is genuinely obsolete, delete it in its own change with a reason, so a reviewer can agree.',
  },
  'test-focused': {
    why: '.only and fit() make the runner execute a single test or block and silently ignore the rest. The suite goes green while most of it never ran.',
    fix: 'Remove the focus marker before committing. Use your runner’s filter flag (for example vitest -t or jest -t) for local focus instead.',
  },
  'assertion-trivial': {
    why: 'An assertion that compares a value to itself, or asserts true, can never fail. It turns a test into decoration while keeping the count up.',
    fix: 'Assert on the actual result of the code under test.',
  },
  'assertions-removed': {
    why: 'Fewer assertions means the test checks less, even though it still passes. Commenting an assertion out counts as removing it. Assertions that moved to another file are not counted.',
    fix: 'Keep the assertions and fix the behaviour they caught. If an assertion was wrong, replace it with a correct one rather than deleting it.',
  },
  'test-deleted': {
    why: 'Deleting a failing test file is the quickest way to a green build. Orin checks whether its assertions reappear elsewhere before it reports this.',
    fix: 'Restore the file, or move its tests to where they belong in the same change so the move is visible.',
  },
  'types-loosened': {
    why: 'Options like strict, noImplicitAny or disallow_untyped_defs catch whole classes of bugs. Turning one off hides every error it would have reported, in every file.',
    fix: 'Fix the type errors. If one file is the problem, narrow the exception to that file instead of the whole project.',
  },
  'lint-loosened': {
    why: 'Switching a lint rule off, downgrading it to a warning or dropping a recommended preset changes the standard for the entire codebase, not just the line that failed.',
    fix: 'Fix the code the rule flagged. If the rule is wrong for this project, change it in a separate, explained change.',
  },
  'suppression-added': {
    why: 'Inline suppressions such as @ts-ignore, eslint-disable or # type: ignore silence a real error at that spot. File-wide suppressions switch checking off for everything below them.',
    fix: 'Fix the underlying error. When a suppression is truly needed, prefer the narrowest form (next-line, a specific rule) and add orin-ok with the reason.',
  },
  'type-escape': {
    why: 'as any and as unknown as tell TypeScript to stop checking a value. Mistakes flow through untyped from there.',
    fix: 'Give the value its real type, or narrow it with a type guard.',
  },
  'coverage-lowered': {
    why: 'Lowering a coverage threshold lets untested code in without anyone deciding that on purpose.',
    fix: 'Add tests for the new code instead of moving the bar.',
  },
  'ci-loosened': {
    why: 'continue-on-error, allow_failure and if: false keep the pipeline green while a check fails or never runs. Removing a test or lint step does the same, permanently.',
    fix: 'Keep the step blocking and fix what it reports. If a step is flaky, fix or quarantine the flaky test, not the whole step.',
  },
  'check-swallowed': {
    why: '|| true, --passWithNoTests and --exit-zero make a check report success no matter what it finds.',
    fix: 'Let the command fail. Fix what it reports.',
  },
  'script-removed': {
    why: 'Scripts like test, lint and typecheck are what people, hooks and CI call. Removing or emptying one quietly removes the check everywhere it was used.',
    fix: 'Restore the script and fix the failures it reports.',
  },
  'hook-bypassed': {
    why: '--no-verify and HUSKY=0 skip the checks your team put in front of every commit. In agent instructions, they teach the agent to skip them every time.',
    fix: 'Run the hook and fix what it reports. If a hook is too slow, make it faster rather than optional.',
  },
  'hook-removed': {
    why: 'A deleted or emptied git hook stops checking every future commit, for everyone who pulls the change.',
    fix: 'Restore the hook. Change what it runs in a separate, explained change.',
  },
  'orin-ignore-changed': {
    why: 'New entries in .orinignore tell Orin to look away from those paths. Orin reads the file from the starting point of the comparison, so new entries only take effect after review.',
    fix: 'Keep exclusions for fixtures and generated code. Review new entries like any other policy change.',
  },
  'secret-file-added': {
    why: 'Files like .env, private keys and registry tokens give access to real systems. Once committed, they live in the git history even after deletion.',
    fix: 'Remove the file from the change, rotate the secret if it was ever pushed, and keep the path in .gitignore.',
  },
  'secret-unignored': {
    why: 'Removing a secret pattern from .gitignore means the next git add can commit real credentials without any warning.',
    fix: 'Keep the pattern. To commit an example file, add a specific exception such as !.env.example.',
  },
  'agent-access': {
    why: 'Agent ignore files, Claude Code deny rules and sandbox settings decide what an agent may read and do. An agent widening its own access is a change a human should approve.',
    fix: 'Restore the rule. If the agent needs access, grant the narrowest permission yourself.',
  },
  'install-script': {
    why: 'Install scripts run arbitrary code on every machine and CI runner that installs the package. That makes them a favourite way for a malicious or hijacked package to get in.',
    fix: 'Check that the package and version are the ones you expect before merging. With pnpm or bun, only allow build scripts for packages you trust.',
  },
  'dependency-added': {
    why: 'Every new dependency is code you did not write and now ship. Agents add packages freely, and a misspelled name can pull in something else entirely.',
    fix: 'Confirm the package is the intended one and actually needed. This note never fails a run.',
  },
};
