// Parse unified diffs (git or plain `diff -u`) into a list of changed files.
// Each file: { path, oldPath, status, binary, added: [{line, text}], removed: [{line, text}] }

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Undo git's C-style path quoting ("a/f\303\274r.txt"). */
export function unquotePath(raw) {
  let p = raw.trim();
  if (!p.startsWith('"')) return p;
  p = p.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch !== '\\') {
      bytes.push(...Buffer.from(ch, 'utf8'));
      continue;
    }
    const next = p[++i];
    if (/[0-7]/.test(next)) {
      bytes.push(parseInt(p.slice(i, i + 3), 8));
      i += 2;
    } else {
      const map = { n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 };
      bytes.push(map[next] ?? next.charCodeAt(0));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

function stripPrefix(p) {
  if (p === '/dev/null') return null;
  // Drop a trailing timestamp from plain `diff -u` headers.
  const tab = p.indexOf('\t');
  if (tab !== -1) p = p.slice(0, tab);
  return p.replace(/^[ab]\//, '');
}

function newFile() {
  return { path: null, oldPath: null, status: 'modified', binary: false, added: [], removed: [] };
}

/**
 * @param {string} text unified diff
 * @returns {Array<object>}
 */
export function parseDiff(text) {
  const files = [];
  const lines = text.split('\n');
  let file = null;
  let oldNo = 0;
  let newNo = 0;
  let oldLeft = 0;
  let newLeft = 0;

  const finish = () => {
    if (file && (file.path || file.oldPath)) {
      if (!file.path) file.path = file.oldPath;
      if (!file.oldPath) file.oldPath = file.path;
      files.push(file);
    }
    file = null;
  };

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (line.endsWith('\r')) line = line.slice(0, -1);

    // Inside a hunk: consume exactly the announced number of lines.
    if (file && (oldLeft > 0 || newLeft > 0)) {
      const tag = line[0];
      const body = line.slice(1);
      if (tag === '+') {
        file.added.push({ line: newNo++, text: body });
        newLeft--;
        continue;
      }
      if (tag === '-') {
        file.removed.push({ line: oldNo++, text: body });
        oldLeft--;
        continue;
      }
      if (tag === ' ' || line === '') {
        oldNo++;
        newNo++;
        oldLeft--;
        newLeft--;
        continue;
      }
      if (tag === '\\') continue; // "\ No newline at end of file"
      // Malformed hunk: fall through and treat as header.
      oldLeft = 0;
      newLeft = 0;
    }

    if (line.startsWith('\\')) continue;

    if (line.startsWith('diff --git ')) {
      finish();
      file = newFile();
      const m = line.match(/^diff --git (".*?"|\S+) (".*?"|\S+)$/);
      if (m) {
        file.oldPath = stripPrefix(unquotePath(m[1]));
        file.path = stripPrefix(unquotePath(m[2]));
      }
      continue;
    }

    if (line.startsWith('--- ') && lines[i + 1] && lines[i + 1].startsWith('+++ ')) {
      if (!file || file.added.length || file.removed.length) {
        finish();
        file = newFile();
      }
      const oldP = stripPrefix(unquotePath(line.slice(4)));
      const newP = stripPrefix(unquotePath(lines[i + 1].slice(4)));
      if (oldP === null) file.status = 'added';
      if (newP === null) file.status = 'deleted';
      file.oldPath = oldP ?? file.oldPath ?? newP;
      file.path = newP ?? file.path ?? oldP;
      if (file.status === 'deleted') file.path = file.oldPath;
      i++;
      continue;
    }

    if (!file) continue;

    if (line.startsWith('new file mode')) file.status = 'added';
    else if (line.startsWith('deleted file mode')) file.status = 'deleted';
    else if (line.startsWith('rename from ')) {
      file.oldPath = unquotePath(line.slice(12));
      file.status = 'renamed';
    } else if (line.startsWith('rename to ')) {
      file.path = unquotePath(line.slice(10));
      file.status = 'renamed';
    } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
      file.binary = true;
    } else {
      const h = line.match(HUNK);
      if (h) {
        oldNo = Number(h[1]);
        oldLeft = h[2] === undefined ? 1 : Number(h[2]);
        newNo = Number(h[3]);
        newLeft = h[4] === undefined ? 1 : Number(h[4]);
        // A zero-length side starts *after* the given line number.
        if (oldLeft === 0) oldNo++;
        if (newLeft === 0) newNo++;
      }
    }
  }
  finish();
  for (const f of files) {
    if (f.status === 'deleted') f.path = f.oldPath;
  }
  return files;
}

/** Build a file entry for a brand-new file that git does not track yet. */
export function fileFromContent(path, content) {
  const f = newFile();
  f.path = path;
  f.oldPath = path;
  f.status = 'added';
  const lines = content.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  f.added = lines.map((text, idx) => ({ line: idx + 1, text: text.replace(/\r$/, '') }));
  return f;
}
