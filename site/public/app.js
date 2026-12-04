// getorin.dev: small, dependency-free interactions.
// One animation clock with a damped scroll value drives every scroll-linked effect.
// Geometry is measured on load and resize only, never inside the frame loop.
(() => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia('(pointer: fine)').matches;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const live = $('#live');
  const DATA = window.ORIN_DEMO;

  // ------------------------------------------------------------------
  // Headings: split into words so they can arrive in steps.
  for (const h of $$('.split')) {
    const words = h.textContent.trim().split(/\s+/);
    h.setAttribute('aria-label', h.textContent.trim());
    h.innerHTML = words.map((w, i) => `<span class="wd" aria-hidden="true"><span style="--wi:${i}">${w}</span></span>`).join(' ');
  }

  // Hero entrance once fonts are in, so the headline does not jump.
  const hero = $('.hero');
  const ready = () => hero && hero.classList.add('ready');
  if (document.fonts && document.fonts.ready) Promise.race([document.fonts.ready, sleep(900)]).then(ready);
  else ready();

  // Reveals: elements arrive once, siblings slightly staggered.
  const reveal = $$('[data-reveal], [data-draw], .split');
  const groups = new Map();
  for (const el of reveal) {
    const p = el.parentElement;
    const i = groups.get(p) || 0;
    el.style.setProperty('--d', `${Math.min(i, 4) * 0.08}s`);
    groups.set(p, i + 1);
  }
  if ('IntersectionObserver' in window && !reduce) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );
    reveal.forEach((el) => io.observe(el));
  } else reveal.forEach((el) => el.classList.add('in'));

  // ------------------------------------------------------------------
  // Elements driven by the clock.
  const nav = $('.nav');
  const sun = $('[data-sun]');
  const d1 = $('.hero .dunes .d1');
  const d2 = $('.hero .dunes .d2');
  const demo = $('#demo');
  const stairPath = $('.stair path');
  const steps = $('.steps');
  const rules = $$('.rule');
  const ptr = $('.nav-ptr');
  const navLinks = $$('.nav nav a[href^="#"]');
  const exSec = $('.ex-sec');
  const exScroller = $('[data-ex]');

  const st = { y: window.scrollY, ys: window.scrollY, vh: window.innerHeight };
  const geo = { heroH: 0, demoTop: 0, stepsTop: 0, rules: [], links: [], exTop: 0, exH: 0 };
  const prev = { sun: -1, d1: -1, d2: -1, demo: -1, stair: -1, ex: -1 };
  const ruleR = new Float32Array(rules.length).fill(-1);
  let stairDrawn = 0;
  let pin = false;

  const absTop = (el) => el.getBoundingClientRect().top + window.scrollY;
  function measure() {
    st.vh = window.innerHeight;
    geo.heroH = hero ? hero.offsetHeight : 0;
    geo.demoTop = demo ? absTop(demo) : 0;
    geo.stepsTop = steps ? absTop(steps) : 0;
    geo.rules = rules.map(absTop);
    geo.links = navLinks.map((a) => {
      const t = document.querySelector(a.getAttribute('href'));
      return t ? absTop(t) : Infinity;
    });
    if (exScroller) {
      geo.exTop = absTop(exScroller);
      geo.exH = exScroller.offsetHeight;
    }
  }

  let activeLink = -2;
  function render(y) {
    const vh = st.vh;
    // The sun sets behind the dunes as the page scrolls; dunes move in layers.
    if (y < geo.heroH + 200) {
      const s = Math.round(y * 0.22 * 10) / 10;
      if (sun && s !== prev.sun) { sun.style.transform = `translate3d(0,${s}px,0)`; prev.sun = s; }
      const a = Math.round(y * 0.09 * 10) / 10;
      if (d1 && a !== prev.d1) { d1.style.transform = `translate3d(0,${a}px,0)`; prev.d1 = a; }
      const b = Math.round(y * 0.04 * 10) / 10;
      if (d2 && b !== prev.d2) { d2.style.transform = `translate3d(0,${b}px,0)`; prev.d2 = b; }
      // The demo window settles onto the dunes as it comes into view.
      if (demo) {
        const q = Math.round(clamp((y + vh - geo.demoTop + 120) / (vh * 0.55)) * 1000) / 1000;
        if (q !== prev.demo) {
          demo.style.transform = q >= 1 ? '' : `translate3d(0,${((1 - q) * 36).toFixed(1)}px,0) scale(${(0.955 + 0.045 * q).toFixed(4)})`;
          prev.demo = q;
        }
      }
    }
    // The stepped line in "How it works" draws once, following the scroll.
    if (stairPath) {
      const p = clamp((y + vh * 0.9 - geo.stepsTop) / (vh * 0.55));
      if (p > stairDrawn) stairDrawn = p;
      const v = Math.round((1 - stairDrawn) * 1000) / 1000;
      if (v !== prev.stair) { stairPath.style.setProperty('--p', v); prev.stair = v; }
    }
    // A small sun rises on each section's line as the section arrives.
    for (let i = 0; i < rules.length; i++) {
      const r = Math.round(clamp((y + vh * 0.92 - geo.rules[i]) / (vh * 0.4)) * 100) / 100;
      if (r !== ruleR[i]) { rules[i].style.setProperty('--r', r); ruleR[i] = r; }
    }
    // The terminal block points at the section you are in.
    if (ptr && navLinks.length) {
      let k = -1;
      for (let i = 0; i < geo.links.length; i++) if (y + vh * 0.35 >= geo.links[i]) k = i;
      if (k !== activeLink) {
        activeLink = k;
        if (k < 0) ptr.style.opacity = '0';
        else {
          const a = navLinks[k];
          ptr.style.opacity = '1';
          ptr.style.width = `${a.offsetWidth - 28}px`;
          ptr.style.transform = `translateX(${a.offsetLeft + 14}px)`;
        }
      }
    }
    if (pin) renderExamples(y);
  }

  let raf = 0;
  let last = 0;
  function tick(t) {
    raf = 0;
    const dt = Math.min(0.064, (t - last) / 1000 || 0.016);
    last = t;
    st.ys += (st.y - st.ys) * (1 - Math.exp(-dt * 11));
    if (Math.abs(st.y - st.ys) < 0.3) st.ys = st.y;
    render(st.ys);
    if (st.ys !== st.y) raf = requestAnimationFrame(tick);
  }
  function kick() {
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }
  function onScroll() {
    st.y = window.scrollY;
    nav.classList.toggle('scrolled', st.y > 8);
    if (reduce) render(st.y);
    else kick();
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => { measure(); onScroll(); }, { passive: true });

  // ------------------------------------------------------------------
  // Examples: on large screens the five examples pass one by one on a pinned stage.
  const exData = DATA && DATA.examples;
  const exEls = exSec && {
    now: $('[data-ex-now]', exSec),
    steps: $$('[data-ex-steps] rect', exSec),
    copy: $('[data-ex-copy]', exSec),
    file: $('[data-ex-file]', exSec),
    diff: $('[data-ex-diff]', exSec),
    out: $('[data-ex-out]', exSec),
    exit: $('[data-ex-exit]', exSec),
    panel: $('.ex-panel.live', exSec),
  };
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cur = { i: -1, lines: [], total: 0, budget: -1, outs: [], shown: -1, hits: [], exitOn: false, caret: null };

  function removedMatch(f, text) {
    if (f.rule === 'assertions-removed' || f.rule === 'test-deleted') return /\b(expect|assert)/.test(text);
    const snip = (f.snippet || '').replace(/^- /, '').replace(/^"|"$/g, '').trim();
    return snip ? text.includes(snip) || snip.includes(text.trim()) : true;
  }

  function buildExample(i) {
    const e = exData[i];
    cur.i = i;
    exEls.now.textContent = String(i + 1).padStart(2, '0');
    exEls.steps.forEach((r, k) => {
      r.classList.toggle('on', k < i);
      r.classList.toggle('cur', k === i);
    });
    exEls.copy.classList.remove('enter');
    exEls.copy.innerHTML =
      `<h3>${esc(e.title)}</h3><p class="ex-lead">${esc(e.lead)}</p><p>${esc(e.text)}</p>` +
      `<ul class="ex-rules">${e.rules.map((r) => `<li><code>${r}</code></li>`).join('')}</ul>`;
    void exEls.copy.offsetWidth;
    exEls.copy.classList.add('enter');
    exEls.panel.classList.remove('enter');
    void exEls.panel.offsetWidth;
    exEls.panel.classList.add('enter');
    exEls.file.textContent = e.diff.map((f) => f.file).join(', ');

    // Diff lines, all present but hidden; they are typed in by scroll position.
    const frag = document.createDocumentFragment();
    cur.lines = [];
    cur.total = 0;
    for (const f of e.diff) {
      const h = document.createElement('div');
      h.className = 'df-h';
      h.textContent = f.file;
      frag.appendChild(h);
      for (const l of f.lines) {
        const row = document.createElement('div');
        if (l.t === 'gap') {
          row.className = 'dl gap pend';
          row.innerHTML = '<span class="ln"></span><span class="sg"></span><code>⋯</code>';
          cur.lines.push({ row, code: null, text: '', start: cur.total, len: 1 });
          cur.total += 1;
        } else {
          row.className = `dl ${l.t} pend`;
          row.innerHTML = `<span class="ln">${l.t === 'del' ? '' : l.n}</span><span class="sg">${l.t === 'add' ? '+' : l.t === 'del' ? '-' : ' '}</span><code></code>`;
          const len = Math.max(1, l.s.length);
          cur.lines.push({ row, code: row.lastChild, text: l.s, start: cur.total, len, file: f.file, t: l.t, n: l.n });
          cur.total += len;
        }
        frag.appendChild(row);
      }
    }
    exEls.diff.replaceChildren(frag);
    exEls.diff.scrollTop = 0;
    cur.budget = -1;

    // Output lines, revealed one by one.
    const ofrag = document.createDocumentFragment();
    cur.outs = [];
    const prompt = document.createElement('span');
    prompt.className = 'ol pend';
    prompt.innerHTML = '<span class="pr">~/acme-api</span> <span class="pc">$</span> orin';
    ofrag.appendChild(prompt);
    cur.outs.push(prompt);
    let k = 0;
    cur.hits = [];
    for (const html of e.out) {
      const el = document.createElement('span');
      el.className = 'ol pend';
      el.innerHTML = html || ' ';
      ofrag.appendChild(el);
      cur.outs.push(el);
      const isF = /^ {2}<span class="[^"]*\b(r|y|c)\b[^"]*">(<i class="g">)?[✕!·]/.test(html);
      if (isF) {
        const f = e.findings[k++];
        if (f) {
          const rows = cur.lines.filter((l) => l.file === f.file && (f.line ? l.t === 'add' && l.n === f.line : l.t === 'del' && removedMatch(f, l.text)));
          cur.hits.push({ at: cur.outs.length - 1, rows: rows.map((l) => l.row) });
        }
      }
    }
    exEls.out.replaceChildren(ofrag);
    cur.shown = -1;
    exEls.exit.textContent = `exit ${e.summary.error ? 1 : 0}`;
    exEls.exit.className = `exit ${e.summary.error ? 'fail' : 'ok'}`;
    cur.exitOn = false;
    if (!cur.caret) {
      cur.caret = document.createElement('span');
      cur.caret.className = 'tcaret';
    }
  }

  function renderExamples(y) {
    const span = geo.exH - st.vh;
    if (span <= 0) return;
    const p = clamp((y - geo.exTop) / span, 0, 0.99999) * exData.length;
    const i = Math.floor(p);
    const sub = p - i;
    if (i !== cur.i) buildExample(i);

    // Typing the diff: a character budget that grows with the scroll.
    const dphase = clamp((sub - 0.04) / 0.46);
    const budget = Math.round(dphase * cur.total);
    if (budget !== cur.budget) {
      cur.budget = budget;
      let typing = null;
      for (const l of cur.lines) {
        const shown = clamp(budget - l.start, 0, l.len);
        const vis = shown > 0;
        if (vis === l.row.classList.contains('pend')) l.row.classList.toggle('pend', !vis);
        if (l.code) {
          const want = shown >= l.len ? l.text : l.text.slice(0, shown);
          if (l.code.firstChild?.nodeValue !== want && !(want === '' && !l.code.firstChild)) l.code.textContent = want;
          if (vis && shown < l.len) typing = l;
        }
      }
      if (typing) typing.code.appendChild(cur.caret);
      else if (cur.caret.parentNode && cur.caret.parentNode.closest('.diff')) cur.caret.remove();
      const lastVis = cur.lines.findLast ? cur.lines.findLast((l) => !l.row.classList.contains('pend')) : null;
      if (lastVis) {
        const over = lastVis.row.offsetTop + lastVis.row.offsetHeight - exEls.diff.clientHeight + 16;
        if (over > 0 && exEls.diff.scrollTop < over) exEls.diff.scrollTop = over;
      }
    }

    // Streaming the output, line by line, and marking the lines Orin points at.
    const ophase = clamp((sub - 0.54) / 0.34);
    const shown = Math.round(ophase * cur.outs.length);
    if (shown !== cur.shown) {
      cur.shown = shown;
      for (let k = 0; k < cur.outs.length; k++) {
        const vis = k < shown;
        if (vis === cur.outs[k].classList.contains('pend')) cur.outs[k].classList.toggle('pend', !vis);
      }
      for (const h of cur.hits) {
        const on = h.at < shown;
        for (const r of h.rows) if (r.classList.contains('hit') !== on) r.classList.toggle('hit', on);
      }
      const o = exEls.out;
      const lastEl = cur.outs[Math.max(0, shown - 1)];
      if (lastEl) {
        const over = lastEl.offsetTop + lastEl.offsetHeight - o.clientHeight + 16;
        o.scrollTop = over > 0 ? over : 0;
      }
      const exitOn = shown >= cur.outs.length;
      if (exitOn !== cur.exitOn) { exEls.exit.classList.toggle('show', exitOn); cur.exitOn = exitOn; }
    }
  }

  const canPin = () => !reduce && exData && exEls && window.matchMedia('(min-width: 961px) and (min-height: 620px)').matches;
  function setPin() {
    const want = !!canPin();
    if (want !== pin) {
      pin = want;
      exSec.classList.toggle('pin', pin);
      if (pin) cur.i = -1;
      measure();
      render(st.ys);
    }
  }
  if (exSec) {
    setPin();
    window.addEventListener('resize', setPin, { passive: true });
  }

  // Start the clock.
  measure();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { measure(); kick(); });
  window.addEventListener('load', () => { measure(); kick(); });
  onScroll();
  render(st.y);

  // ------------------------------------------------------------------
  // Magnetic install boxes, as on our own site: a small pull toward the pointer.
  if (finePointer && !reduce) {
    for (const el of $$('[data-magnet]')) {
      el.style.transition = 'transform .5s cubic-bezier(.22,.8,.2,1), border-color .2s';
      el.addEventListener('pointermove', (ev) => {
        const r = el.getBoundingClientRect();
        const dx = (ev.clientX - (r.left + r.width / 2)) / r.width;
        const dy = (ev.clientY - (r.top + r.height / 2)) / r.height;
        el.style.transform = `translate(${(dx * 8).toFixed(1)}px, ${(dy * 6).toFixed(1)}px)`;
      });
      el.addEventListener('pointerleave', () => (el.style.transform = ''));
    }
  }

  // Copy buttons.
  for (const btn of $$('.copy')) {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy;
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:absolute;left:-9999px';
        document.body.appendChild(ta);
        ta.select();
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        ta.remove();
      }
      btn.textContent = ok ? 'Copied' : 'Select and copy';
      if (ok && live) live.textContent = 'Command copied';
      setTimeout(() => (btn.textContent = 'Copy'), 1600);
    });
  }

  // Accessible tabs (used for "Use it").
  function tabs(list) {
    const btns = $$('[role="tab"]', list);
    const select = (b, focus) => {
      for (const x of btns) {
        const on = x === b;
        x.setAttribute('aria-selected', String(on));
        x.tabIndex = on ? 0 : -1;
        const panel = x.getAttribute('aria-controls');
        if (panel) document.getElementById(panel).hidden = !on;
      }
      if (focus) b.focus();
    };
    btns.forEach((b, i) => {
      b.tabIndex = b.getAttribute('aria-selected') === 'true' ? 0 : -1;
      b.addEventListener('click', () => select(b, false));
      b.addEventListener('keydown', (e) => {
        const k = e.key;
        let j = null;
        if (k === 'ArrowRight') j = (i + 1) % btns.length;
        if (k === 'ArrowLeft') j = (i - 1 + btns.length) % btns.length;
        if (k === 'Home') j = 0;
        if (k === 'End') j = btns.length - 1;
        if (j !== null) {
          e.preventDefault();
          select(btns[j], true);
        }
      });
    });
  }
  const useTabs = $('.use-tabs');
  if (useTabs) tabs(useTabs);

  // ------------------------------------------------------------------
  // The hero demo: real output from real runs, typed as a terminal would.
  if (!demo || !DATA) return;
  const scenarios = Object.fromEntries(DATA.hero.map((s) => [s.id, s]));
  const diffEl = $('[data-diff]', demo);
  const outEl = $('[data-out]', demo);
  let run = 0;
  let current = 'skip';
  let touched = false;
  let inView = false;

  function renderDiff(s) {
    diffEl.innerHTML = s.diff
      .map(
        (f) =>
          `<div class="df"><div class="df-h">${esc(f.file)}</div>` +
          f.lines
            .map((l) => {
              if (l.t === 'gap') return '<div class="dl gap"><span class="ln"></span><span class="sg"></span><code>⋯</code></div>';
              const sign = l.t === 'add' ? '+' : l.t === 'del' ? '-' : ' ';
              return `<div class="dl ${l.t}" data-f="${esc(f.file)}" data-n="${l.t === 'del' ? '' : l.n}"><span class="ln">${l.t === 'del' ? '' : l.n}</span><span class="sg">${sign}</span><code>${esc(l.s) || ' '}</code></div>`;
            })
            .join('') +
          '</div>',
      )
      .join('');
    diffEl.scrollTop = 0;
  }

  function linesFor(fnd) {
    const sel = $$(`.dl[data-f="${CSS.escape(fnd.file)}"]`, diffEl);
    if (fnd.line) return sel.filter((d) => d.dataset.n === String(fnd.line) && d.classList.contains('add'));
    const dels = sel.filter((d) => d.classList.contains('del'));
    const pick = dels.filter((d) => removedMatch(fnd, d.querySelector('code').textContent));
    return pick.length ? pick : dels;
  }

  function mark(fnd, { flash = false, scroll = true } = {}) {
    const els = linesFor(fnd);
    els.forEach((d) => {
      d.classList.add('hit');
      if (flash) {
        d.classList.remove('flash');
        void d.offsetWidth;
        d.classList.add('flash');
      }
    });
    if (scroll && els[0]) {
      const top = els[0].offsetTop - diffEl.clientHeight * 0.35;
      diffEl.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
    }
  }

  const isFindingLine = (html) => /^ {2}<span class="[^"]*\b(r|y|c)\b[^"]*"><i class="g">[✕!]<\/i>|^ {2}<span class="[^"]*\b(r|y|c)\b[^"]*">[·!]/.test(html);

  function addLine(html, cls = '') {
    const el = document.createElement('span');
    el.className = 'ol' + (cls ? ' ' + cls : '');
    el.innerHTML = html || ' ';
    outEl.appendChild(el);
    if (outEl.scrollHeight > outEl.clientHeight) outEl.scrollTop = outEl.scrollHeight;
    return el;
  }

  async function play(id) {
    const my = ++run;
    current = id;
    const s = scenarios[id];
    renderDiff(s);
    outEl.innerHTML = '';
    outEl.setAttribute('aria-busy', 'true');
    const alive = () => my === run;
    const prompt = addLine('<span class="pr">~/acme-api</span> <span class="pc">$</span> <span class="cmdt"></span><span class="caret"></span>');
    const cmdt = $('.cmdt', prompt);
    if (!reduce) {
      await sleep(380);
      for (const ch of 'orin') {
        if (!alive()) return;
        cmdt.textContent += ch;
        await sleep(70 + Math.random() * 70);
      }
      await sleep(320);
    } else cmdt.textContent = 'orin';
    if (!alive()) return;
    $('.caret', prompt)?.remove();
    let k = 0;
    for (const html of s.out) {
      if (!alive()) return;
      const f = isFindingLine(html) ? s.findings[k++] : null;
      const el = addLine(html, f ? 'f' : '');
      if (f) {
        el.dataset.k = String(k - 1);
        el.setAttribute('role', 'button');
        el.tabIndex = 0;
        el.title = `Show ${f.file}${f.line ? ' line ' + f.line : ''} in the diff`;
        mark(f, { flash: !reduce, scroll: !reduce });
      }
      if (!reduce) await sleep(!html.trim() ? 30 : /guardrail|to review|No loosened/.test(html) ? 220 : 40 + Math.random() * 45);
    }
    addLine('<span class="pr">~/acme-api</span> <span class="pc">$</span> <span class="caret"></span>');
    outEl.removeAttribute('aria-busy');
    if (reduce) {
      diffEl.scrollTop = 0;
      return;
    }
    // Keep showing scenarios while nobody has touched the demo.
    await sleep(4200);
    if (!alive() || touched || !inView) return;
    const ids = DATA.hero.map((h) => h.id);
    select(ids[(ids.indexOf(id) + 1) % ids.length], true);
  }

  const tabList = $('.demo-tabs', demo);
  const tabBtns = $$('[role="tab"]', tabList);
  function select(id, auto = false) {
    for (const b of tabBtns) {
      const on = b.dataset.s === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && auto) tabList.scrollTo({ left: b.offsetLeft - 12, behavior: 'smooth' });
    }
    play(id);
  }
  tabBtns.forEach((b, i) => {
    b.tabIndex = b.getAttribute('aria-selected') === 'true' ? 0 : -1;
    b.addEventListener('click', () => {
      touched = true;
      select(b.dataset.s);
    });
    b.addEventListener('keydown', (e) => {
      const j = e.key === 'ArrowRight' ? (i + 1) % tabBtns.length : e.key === 'ArrowLeft' ? (i - 1 + tabBtns.length) % tabBtns.length : null;
      if (j === null) return;
      e.preventDefault();
      touched = true;
      tabBtns[j].focus();
      select(tabBtns[j].dataset.s);
    });
  });

  const pick = (el) => {
    const s = scenarios[current];
    const f = s.findings[Number(el.dataset.k)];
    if (!f) return;
    touched = true;
    $$('.ol.sel', outEl).forEach((x) => x.classList.remove('sel'));
    el.classList.add('sel');
    mark(f, { flash: !reduce, scroll: true });
  };
  outEl.addEventListener('click', (e) => {
    const el = e.target.closest('.ol.f');
    if (el) pick(el);
  });
  outEl.addEventListener('keydown', (e) => {
    const el = e.target.closest('.ol.f');
    if (el && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      pick(el);
    }
  });
  demo.addEventListener('pointerdown', () => (touched = true), { once: true });

  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    play('skip');
  };
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        inView = entries.some((e) => e.isIntersecting);
        if (inView) start();
      },
      { threshold: 0.3 },
    ).observe(demo);
  } else start();
})();
