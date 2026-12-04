// Classify file paths so rules only look where they make sense.

export function basename(p) {
  const i = p.lastIndexOf('/');
  return i === -1 ? p : p.slice(i + 1);
}

export function ext(p) {
  const b = basename(p);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase();
}

const JS = new Set(['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro']);
const CODE = new Set([
  ...JS,
  'py', 'pyi', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'cs', 'fs', 'rb', 'php', 'swift',
  'm', 'mm', 'c', 'cc', 'cpp', 'cxx', 'h', 'hpp', 'dart', 'ex', 'exs', 'lua', 'zig',
]);

export function lang(p) {
  const e = ext(p);
  if (JS.has(e)) return 'js';
  if (e === 'py' || e === 'pyi') return 'py';
  if (e === 'go') return 'go';
  if (e === 'rs') return 'rust';
  if (e === 'java' || e === 'kt' || e === 'kts' || e === 'scala') return 'jvm';
  if (e === 'cs' || e === 'fs') return 'dotnet';
  if (e === 'rb') return 'ruby';
  if (e === 'php') return 'php';
  if (e === 'swift' || e === 'm' || e === 'mm') return 'swift';
  if (['c', 'cc', 'cpp', 'cxx', 'h', 'hpp'].includes(e)) return 'c';
  return null;
}

export function isCode(p) {
  return CODE.has(ext(p));
}

export function isTestFile(p) {
  const lower = p.toLowerCase();
  const b = basename(lower);
  if (!isCode(p)) return false;
  if (/(^|\/)(__tests__|__test__|tests?|specs?|e2e|integration-tests?)\//.test(lower)) return true;
  if (/\.(test|spec|e2e|cy)\.[a-z]+$/.test(b)) return true;
  if (/_test\.(go|py|rb|exs?)$/.test(b) || /_spec\.rb$/.test(b)) return true;
  if (/^test_.*\.py$/.test(b)) return true;
  const orig = basename(p);
  if (/(Test|Tests|Spec|IT)\.(java|kt|kts|scala|cs|swift)$/.test(orig)) return true;
  if (/Test\.php$/.test(orig)) return true;
  return false;
}

export function isMarkdown(p) {
  return ['md', 'mdx', 'markdown', 'txt', 'rst', 'adoc'].includes(ext(p));
}

export function isCiFile(p) {
  const lower = p.toLowerCase();
  return (
    /^\.github\/workflows\/[^/]+\.ya?ml$/.test(lower) ||
    /^\.github\/actions\/.+\.ya?ml$/.test(lower) ||
    /(^|\/)\.gitlab-ci\.ya?ml$/.test(lower) ||
    /^\.gitlab\/.+\.ya?ml$/.test(lower) ||
    /^\.circleci\/config\.ya?ml$/.test(lower) ||
    /(^|\/)azure-pipelines\.ya?ml$/.test(lower) ||
    /(^|\/)bitbucket-pipelines\.ya?ml$/.test(lower) ||
    /^\.buildkite\/.+\.ya?ml$/.test(lower) ||
    /(^|\/)\.travis\.ya?ml$/.test(lower) ||
    /^\.woodpecker(\/.+)?\.ya?ml$/.test(lower) ||
    /(^|\/)jenkinsfile$/.test(lower)
  );
}

export function isHookFile(p) {
  const lower = p.toLowerCase();
  if (/^\.husky\/_\//.test(lower)) return false;
  return (
    /(^|\/)\.husky\/[^/]+$/.test(lower) ||
    /(^|\/)\.githooks?\/[^/]+$/.test(lower) ||
    /(^|\/)\.git-hooks\/[^/]+$/.test(lower) ||
    /(^|\/)\.?lefthook(-local)?\.(ya?ml|json|toml)$/.test(lower) ||
    /(^|\/)\.pre-commit-config\.ya?ml$/.test(lower) ||
    /(^|\/)\.simple-git-hooks\.(json|js|cjs)$/.test(lower)
  );
}

export function isTsConfig(p) {
  return /(^|\/)(tsconfig|jsconfig)(\.[\w.-]+)?\.json$/i.test(p);
}

export function isPyTypeConfig(p) {
  const b = basename(p).toLowerCase();
  return ['pyproject.toml', 'mypy.ini', '.mypy.ini', 'setup.cfg', 'pyrightconfig.json', 'tox.ini'].includes(b);
}

export function isLintConfig(p) {
  const b = basename(p).toLowerCase();
  return (
    /^\.eslintrc(\.(json|js|cjs|mjs|ya?ml))?$/.test(b) ||
    /^eslint\.config\.(js|cjs|mjs|ts|mts|cts)$/.test(b) ||
    /^biome\.jsonc?$/.test(b) ||
    /^\.?oxlintrc\.json$/.test(b) ||
    b === 'oxlint.json' ||
    b === 'deno.json' ||
    b === 'deno.jsonc' ||
    /^\.?ruff\.toml$/.test(b) ||
    b === '.flake8' ||
    b === '.pylintrc' ||
    b === 'pylintrc' ||
    b === 'pyproject.toml' ||
    b === 'setup.cfg' ||
    b === 'tox.ini' ||
    /^\.golangci\.(ya?ml|toml|json)$/.test(b) ||
    b === '.rubocop.yml' ||
    b === '.swiftlint.yml' ||
    b === 'clippy.toml' ||
    b === '.clippy.toml' ||
    b === 'phpstan.neon' ||
    b === 'phpstan.neon.dist' ||
    b === 'detekt.yml'
  );
}

export function isCoverageConfig(p) {
  const b = basename(p).toLowerCase();
  if (isCiFile(p)) return true;
  return (
    /^(jest|vitest|vite|karma|playwright|ava|c8|nyc)\.config\.[\w]+$/.test(b) ||
    /^vitest\.workspace\.[\w]+$/.test(b) ||
    /^\.(nycrc|c8rc)(\.(json|ya?ml))?$/.test(b) ||
    /^codecov\.ya?ml$/.test(b) ||
    /^\.codecov\.ya?ml$/.test(b) ||
    b === '.coveragerc' ||
    b === 'pyproject.toml' ||
    b === 'setup.cfg' ||
    b === 'tox.ini' ||
    b === 'pytest.ini' ||
    b === 'package.json' ||
    b === 'makefile' ||
    b === 'phpunit.xml' ||
    b === 'phpunit.xml.dist' ||
    b === '.simplecov'
  );
}

export function isGitignore(p) {
  return basename(p) === '.gitignore';
}

const AGENT_IGNORE = new Set([
  '.cursorignore',
  '.cursorindexingignore',
  '.aiexclude',
  '.geminiignore',
  '.aiderignore',
  '.codeiumignore',
  '.claudeignore',
  '.agentignore',
  '.agentsignore',
  '.continueignore',
  '.copilotignore',
  '.windsurfignore',
  '.clineignore',
  '.rooignore',
  '.kiroignore',
]);

export function isAgentIgnore(p) {
  return AGENT_IGNORE.has(basename(p).toLowerCase());
}

export function isClaudeSettings(p) {
  return /(^|\/)\.claude\/settings(\.local)?\.json$/.test(p);
}

export function isCodexConfig(p) {
  return /(^|\/)\.codex\/config\.toml$/.test(p);
}

export function isPackageJson(p) {
  return basename(p) === 'package.json';
}

export function isNpmLock(p) {
  const b = basename(p);
  return b === 'package-lock.json' || b === 'npm-shrinkwrap.json';
}

export function isPnpmLock(p) {
  return basename(p) === 'pnpm-lock.yaml';
}

export function isRequirements(p) {
  return /^requirements([-_.][\w.-]+)?\.(txt|in)$/i.test(basename(p));
}

const SECRET_EXAMPLE = /\.(example|sample|template|tmpl|dist|defaults?|schema|ci)$/i;

export function isSecretFile(p) {
  const b = basename(p);
  const lower = b.toLowerCase();
  if (/^\.env(\..+)?$/.test(lower) || /\.env$/.test(lower)) return !SECRET_EXAMPLE.test(lower) && lower !== '.envrc';
  if (/\.(pem|key|p12|pfx|jks|keystore|p8|ppk|asc|gpg)$/.test(lower)) {
    return !/\.pub(\.|$)/.test(lower) && !/public/.test(lower);
  }
  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(lower)) return true;
  if (lower === '.netrc' || lower === '_netrc' || lower === '.pgpass' || lower === '.htpasswd') return true;
  if (/^credentials(\.json)?$/.test(lower) || /^service[-_]?account.*\.json$/.test(lower)) return true;
  if (/\.tfvars$/.test(lower) || /\.tfstate$/.test(lower)) return true;
  return false;
}
