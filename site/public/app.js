// getorin.dev: small, dependency-free interactions.
(() => {
  const doc = document.documentElement;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia('(pointer: fine)').matches;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const live = $('#live');

  // Hero entrance once fonts are in, so the headline does not jump.
  const hero = $('.hero');
  const ready = () => hero && hero.classList.add('ready');
  if (document.fonts && document.fonts.ready) Promise.race([document.fonts.ready, sleep(900)]).then(ready);
  else ready();

  // Nav border after scrolling.
  const nav = $('.nav');
  const onScrollNav = () => nav.classList.toggle('scrolled', window.scrollY > 8);
  onScrollNav();

  // Reveals: elements fade up once, siblings slightly staggered.
  const reveal = $$('[data-reveal], [data-draw]');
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

  // Scroll-linked: the sun sets behind the dunes as you scroll; the stepped line draws.
  const sun = $('[data-sun]');
  const stepsLine = $('.stair path');
  const steps = $('.steps');
  let ticking = false;
  let drawn = 0;
  function onScroll() {
    onScrollNav();
    if (reduce || ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = window.scrollY;
      if (sun && y < 1600) sun.style.transform = `translate3d(0, ${(y * 0.22).toFixed(1)}px, 0)`;
      if (steps && stepsLine) {
        const r = steps.getBoundingClientRect();
        const vh = window.innerHeight;
        const p = Math.max(0, Math.min(1, (vh * 0.9 - r.top) / (vh * 0.55)));
        if (p > drawn) drawn = p; // draw once, never undraw
        stepsLine.style.setProperty('--p', (1 - drawn).toFixed(3));
      }
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  if (reduce && stepsLine) stepsLine.style.setProperty('--p', '0');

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
  function tabs(list, onSelect) {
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
      onSelect && onSelect(b);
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
    return { select, btns };
  }
  const useTabs = $('.use-tabs');
  if (useTabs) tabs(useTabs);

  // ---------------------------------------------------------------------
  // The live demo: real output from real runs, typed as a terminal would.
  const demo = $('#demo');
  const DATA = window.ORIN_DEMO;
  if (!demo || !DATA) return;
  const scenarios = Object.fromEntries(DATA.hero.map((s) => [s.id, s]));
  const diffEl = $('[data-diff]', demo);
  const outEl = $('[data-out]', demo);
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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
    const text = (d) => d.querySelector('code').textContent;
    let pick;
    if (fnd.rule === 'assertions-removed' || fnd.rule === 'test-deleted') pick = dels.filter((d) => /\b(expect|assert)/.test(text(d)));
    else {
      const snip = (fnd.snippet || '').replace(/^- /, '').replace(/^"|"$/g, '').trim();
      pick = snip ? dels.filter((d) => text(d).includes(snip) || snip.includes(text(d).trim())) : dels;
    }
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
      if (on && auto) b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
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
