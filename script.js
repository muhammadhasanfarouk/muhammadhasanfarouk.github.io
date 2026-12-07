// Lightbox: any image with class "zoomable-img" opens full screen; click or Esc closes it.
(function () {
  const box = document.getElementById('lightbox');
  const img = document.getElementById('lightbox-img');
  if (!box || !img) return;

  const close = () => box.classList.remove('open');

  document.querySelectorAll('.zoomable-img').forEach((el) => {
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'button');
    const open = () => {
      img.src = el.dataset.full || el.src;
      img.alt = el.alt;
      box.classList.add('open');
    };
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
  });

  box.addEventListener('click', close);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
})();

// Reveal-on-scroll
(function () {
  const els = document.querySelectorAll('.scroll-animate');
  if (!('IntersectionObserver' in window)) {
    els.forEach((el) => el.classList.add('in-view'));
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in-view');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });
  els.forEach((el) => observer.observe(el));
})();

// Footer year
document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = new Date().getFullYear(); });

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Scroll progress line under the header
(function () {
  const bar = document.querySelector('.progress');
  if (!bar) return;
  let queued = false;
  const update = () => {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    bar.style.setProperty('--p', max > 0 ? Math.min(1, window.scrollY / max) : 0);
    queued = false;
  };
  window.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(update); } }, { passive: true });
  update();
})();

// Soft light that follows the cursor on cards
(function () {
  if (!window.matchMedia('(hover: hover)').matches) return;
  document.querySelectorAll('.card, .edu-item, .demo, .ps-feature, .chart').forEach((el) => {
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
    });
    el.addEventListener('pointerleave', () => {
      el.style.setProperty('--mx', '-600px');
      el.style.setProperty('--my', '-600px');
    });
  });
})();

// Count-up for numbers marked with data-count
(function () {
  const els = document.querySelectorAll('[data-count]');
  if (!els.length || reduceMotion || !('IntersectionObserver' in window)) return;
  const run = (el) => {
    const target = parseFloat(el.dataset.count);
    const dec = parseInt(el.dataset.dec || '0', 10);
    const suffix = el.dataset.suffix || '';
    const start = performance.now();
    const dur = 1300;
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = (target * eased).toFixed(dec) + suffix;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { run(e.target); io.unobserve(e.target); } });
  }, { threshold: 0.6 });
  els.forEach((el) => io.observe(el));
})();

// Interactive demo: row blocks across MPI ranks, OpenMP threads inside each block,
// colour -> greyscale per pixel. An illustration of the decomposition, not a benchmark.
(function () {
  const root = document.getElementById('decomp');
  if (!root) return;
  const cv = root.querySelector('canvas');
  const ctx = cv.getContext('2d');
  const out = root.querySelector('.demo-out');
  const W = cv.width, H = cv.height;
  const STEP_MS = 30;

  // Colourful source image (generated, so no image loading is needed)
  const src = new Uint8ClampedArray(W * H * 4);
  const grey = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      const a = Math.sin(u * 5.5 + Math.sin(v * 3.2) * 1.6);
      const b = Math.sin(v * 6.5 - u * 2.4 + a);
      const t = 0.5 + 0.25 * (a + b);
      const i = (y * W + x) * 4;
      const r0 = 255 * (0.55 + 0.45 * Math.cos(6.2832 * (t + 0.02)));
      const g0 = 255 * (0.50 + 0.40 * Math.cos(6.2832 * (t + 0.30)));
      const b0 = 255 * (0.55 + 0.45 * Math.cos(6.2832 * (t + 0.58)));
      // soften the palette so it suits the site
      const m = 0.299 * r0 + 0.587 * g0 + 0.114 * b0, k = 0.55;
      const r = m + (r0 - m) * k, g = m + (g0 - m) * k, bl = m + (b0 - m) * k;
      src[i] = r; src[i + 1] = g; src[i + 2] = bl; src[i + 3] = 255;
      const l = 0.299 * r + 0.587 * g + 0.114 * bl;
      grey[i] = l; grey[i + 1] = l; grey[i + 2] = l; grey[i + 3] = 255;
    }
  }
  const view = new ImageData(new Uint8ClampedArray(src), W, H);

  const state = { ranks: 4, threads: 2 };
  let workers = [], blocks = [], total = 0, step = 0, done = false;
  let visible = false, timer = null;

  const setup = () => {
    view.data.set(src);
    workers = []; blocks = [];
    const R = state.ranks, T = state.threads;
    for (let r = 0; r < R; r++) {
      const b0 = Math.floor(r * H / R), b1 = Math.floor((r + 1) * H / R);
      blocks.push([b0, b1]);
      for (let t = 0; t < T; t++) {
        const c0 = b0 + Math.floor(t * (b1 - b0) / T), c1 = b0 + Math.floor((t + 1) * (b1 - b0) / T);
        workers.push({ start: c0, pos: c0, end: c1 });
      }
    }
    total = Math.max(...workers.map((w) => w.end - w.start));
    step = 0; done = false;
  };

  const tick = () => {
    for (const w of workers) {
      if (w.pos < w.end) {
        view.data.set(grey.subarray(w.pos * W * 4, (w.pos + 1) * W * 4), w.pos * W * 4);
        w.pos++;
      }
    }
    step++;
    if (step >= total) done = true;
  };

  const draw = () => {
    ctx.putImageData(view, 0, 0);
    // thread chunk boundaries (faint)
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    for (const w of workers) if (!blocks.some((b) => b[0] === w.start)) ctx.fillRect(0, w.start, W, 1);
    // active row of every thread
    if (!done) {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      for (const w of workers) if (w.pos < w.end) ctx.fillRect(0, w.pos, W, 1);
    }
    // rank blocks and labels
    ctx.font = '500 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    blocks.forEach(([b0, b1], r) => {
      if (r > 0) { ctx.fillStyle = 'rgba(8,8,8,0.9)'; ctx.fillRect(0, b0 - 1, W, 2); }
      const label = `rank ${r}`;
      const tw = ctx.measureText(label).width;
      const h = b1 - b0;
      const y = b0 + Math.min(14, h / 2);
      ctx.fillStyle = 'rgba(0,0,0,0.62)';
      ctx.fillRect(6, y - 8, tw + 10, 16);
      ctx.fillStyle = '#e6e0d4';
      ctx.fillText(label, 11, y + 0.5);
    });
    const R = state.ranks, T = state.threads, n = R * T;
    out.textContent = done
      ? `Done in ${total} steps with ${n} worker${n > 1 ? 's' : ''}. One worker needs ${H}.`
      : `${R} rank${R > 1 ? 's' : ''} × ${T} thread${T > 1 ? 's' : ''} = ${n} worker${n > 1 ? 's' : ''} · step ${step} / ${total}`;
  };

  const stop = () => { clearTimeout(timer); timer = null; };
  const loop = () => {
    if (!visible) { timer = null; return; }
    if (done) { timer = setTimeout(() => { setup(); draw(); loop(); }, 2000); return; }
    tick(); draw();
    timer = setTimeout(loop, STEP_MS);
  };
  const restart = () => {
    stop(); setup();
    if (reduceMotion) { while (!done) tick(); draw(); return; }
    draw(); if (visible) loop();
  };

  root.querySelectorAll('.seg').forEach((seg) => {
    const key = seg.dataset.key;
    const buttons = seg.querySelectorAll('button');
    const mark = () => buttons.forEach((b) => {
      const on = +b.dataset.v === state[key];
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
    buttons.forEach((b) => b.addEventListener('click', () => { state[key] = +b.dataset.v; mark(); restart(); }));
    mark();
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => {
      visible = entries[0].isIntersecting;
      if (visible && !timer && !reduceMotion) loop(); else if (!visible) stop();
    }, { threshold: 0.2 }).observe(cv);
  } else { visible = true; }
  restart();
})();

// ---------- Theme toggle (choice is remembered) ----------
function setTheme(light) {
  const d = document.documentElement;
  if (light) d.setAttribute('data-theme', 'light'); else d.removeAttribute('data-theme');
  try { localStorage.setItem('theme', light ? 'light' : 'dark'); } catch (e) { /* private mode */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', light ? '#f4f0e8' : '#000000');
}
function toggleTheme() { setTheme(document.documentElement.getAttribute('data-theme') !== 'light'); }
document.querySelectorAll('[data-theme-toggle]').forEach((b) => b.addEventListener('click', toggleTheme));
if (document.documentElement.getAttribute('data-theme') === 'light') setTheme(true);

// ---------- Small toast message ----------
function toast(msg) {
  let t = document.querySelector('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 1800);
}

// The contact address is read from the page's own mailto link, so it lives in one place.
const MAILTO = (document.querySelector('a[href^="mailto:"]') || {}).href || '';
const EMAIL = MAILTO.replace(/^mailto:/, '');

function copyEmail() {
  if (!EMAIL) return;
  const done = () => toast('Email address copied');
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(EMAIL).then(done, () => window.prompt('Copy the email address:', EMAIL));
  } else {
    window.prompt('Copy the email address:', EMAIL);
  }
}

// ---------- Command menu (Ctrl K / Cmd K) ----------
(function () {
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  document.querySelectorAll('.kbd-btn kbd, .ftr-bottom kbd').forEach((k) => { k.textContent = isMac ? '⌘ K' : 'Ctrl K'; });

  const ITEMS = [
    { label: 'Home', hint: 'Page', href: 'index.html' },
    { label: 'HPC & Scientific Computing', hint: 'Page', href: 'hpc.html' },
    { label: 'Notes', hint: 'Page', href: 'notes.html' },
    { label: 'Experience', hint: 'Home', href: 'index.html#experience' },
    { label: 'Projects', hint: 'Home', href: 'index.html#projects' },
    { label: 'Problem solving', hint: 'Home', href: 'index.html#problem-solving' },
    { label: 'Skills', hint: 'Home', href: 'index.html#skills' },
    { label: 'Education', hint: 'Home', href: 'index.html#education' },
    { label: 'Volunteering', hint: 'Home', href: 'index.html#volunteering' },
    { label: 'HiPer-FC cluster', hint: 'HPC', href: 'hpc.html#hiperfc' },
    { label: 'INFN–SESAME school', hint: 'HPC', href: 'hpc.html#infn' },
    { label: 'Benchmarks: MPI + OpenMP', hint: 'HPC', href: 'hpc.html#benchmarks' },
    { label: 'Coursework', hint: 'HPC', href: 'hpc.html#coursework' },
    { label: 'Why reversing two loops made my code 2.9× slower', hint: 'Note', href: 'notes-loop-order.html' },
    { label: 'How a small research cluster fits together', hint: 'Note', href: 'notes-cluster.html' },
    { label: 'Resume (PDF)', hint: 'Open', href: 'files/resume.pdf', ext: true },
    { label: 'GitHub', hint: 'Open', href: 'https://github.com/muhammadhasanfarouk', ext: true },
    { label: 'LinkedIn', hint: 'Open', href: 'https://www.linkedin.com/in/muhammadhasanfarouk', ext: true },
    { label: 'NeetCode solutions (C++)', hint: 'Open', href: 'https://github.com/muhammadhasanfarouk/neetcode-submissions', ext: true },
    { label: 'Codeforces profile', hint: 'Open', href: 'https://codeforces.com/profile/muhammadhasanx', ext: true },
    { label: 'Copy email address', hint: 'Action', run: copyEmail },
    { label: 'Send an email', hint: 'Action', run: () => { if (MAILTO) window.location.href = MAILTO; } },
    { label: 'Switch light / dark theme', hint: 'Action', run: toggleTheme },
    { label: 'Print this page', hint: 'Action', run: () => window.print() },
  ];

  const wrap = document.createElement('div');
  wrap.className = 'cmdk';
  wrap.innerHTML = `
    <div class="cmdk-panel" role="dialog" aria-modal="true" aria-label="Command menu">
      <input class="cmdk-input" type="text" placeholder="Jump to a section, open a link, or run an action…"
        aria-label="Search" autocomplete="off" spellcheck="false" />
      <ul class="cmdk-list" role="listbox"></ul>
      <div class="cmdk-foot"><span>↑↓ move</span><span>↵ open</span><span>esc close</span></div>
    </div>`;
  document.body.appendChild(wrap);
  const input = wrap.querySelector('.cmdk-input');
  const list = wrap.querySelector('.cmdk-list');
  let shown = [], sel = 0, lastFocus = null;

  const render = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = ITEMS.filter((it) => words.every((w) => (it.label + ' ' + it.hint).toLowerCase().includes(w)));
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = '';
    if (!shown.length) { list.innerHTML = '<li class="cmdk-empty">No matches</li>'; return; }
    shown.forEach((it, i) => {
      const li = document.createElement('li');
      li.className = 'cmdk-item';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', i === sel);
      const a = document.createElement('span'); a.textContent = it.label;
      const b = document.createElement('span'); b.className = 'cmdk-hint'; b.textContent = it.hint;
      li.append(a, b);
      li.addEventListener('mousemove', () => { if (sel !== i) { sel = i; mark(); } });
      li.addEventListener('click', () => run(it));
      list.appendChild(li);
    });
  };
  const mark = () => list.querySelectorAll('.cmdk-item').forEach((li, i) => {
    li.setAttribute('aria-selected', i === sel);
    if (i === sel) li.scrollIntoView({ block: 'nearest' });
  });
  const open = () => {
    lastFocus = document.activeElement;
    wrap.classList.add('open'); input.value = ''; sel = 0; render();
    setTimeout(() => input.focus(), 0);
  };
  const close = () => { wrap.classList.remove('open'); if (lastFocus && lastFocus.focus) lastFocus.focus(); };
  const run = (it) => {
    close();
    if (it.run) { it.run(); return; }
    if (it.ext) window.open(it.href, '_blank', 'noopener'); else window.location.href = it.href;
  };

  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + shown.length) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'Enter' && shown[sel]) { e.preventDefault(); run(shown[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (wrap.classList.contains('open')) close(); else open();
    }
  });
  document.querySelectorAll('[data-cmdk]').forEach((b) => b.addEventListener('click', open));
})();

// ---------- Recently on GitHub (live, cached for an hour) ----------
(async function () {
  const box = document.getElementById('gh-activity');
  if (!box) return;
  const KEY = 'gh-repos-v1';
  let data = null;
  try {
    const c = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (c && Date.now() - c.t < 3600e3) data = c.d;
  } catch (e) { /* ignore */ }
  if (!data) {
    try {
      const r = await fetch('https://api.github.com/users/muhammadhasanfarouk/repos?sort=pushed&per_page=12');
      if (!r.ok) return;
      const repos = await r.json();
      data = repos
        .filter((x) => !x.fork && x.name !== 'muhammadhasanfarouk.github.io' && !/assignment|homework|^test/i.test(x.name))
        .slice(0, 4)
        .map((x) => ({ n: x.name, d: x.description, l: x.language, p: x.pushed_at, u: x.html_url }));
      try { sessionStorage.setItem(KEY, JSON.stringify({ t: Date.now(), d: data })); } catch (e) { /* ignore */ }
    } catch (e) { return; }
  }
  if (!data || !data.length) return;
  const list = box.querySelector('.gh-list');
  data.forEach((x) => {
    const a = document.createElement('a');
    a.className = 'gh-item'; a.href = x.u; a.target = '_blank'; a.rel = 'noopener';
    const n = document.createElement('span'); n.className = 'gh-name'; n.textContent = x.n.replace(/-/g, ' ');
    const d = document.createElement('span'); d.className = 'gh-desc'; d.textContent = x.d || '';
    const m = document.createElement('span'); m.className = 'gh-meta';
    const when = new Date(x.p).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
    m.textContent = `${x.l || 'Code'} · updated ${when}`;
    a.append(n, d, m);
    list.appendChild(a);
  });
  box.hidden = false;
})();

// ---------- Interactive benchmark chart (data: Image-Parallel-Processing README) ----------
(function () {
  const root = document.getElementById('bench-chart');
  if (!root) return;
  const CFG = ['Sequential', '8 × 2', '8 × 4', '8 × 6', '8 × 8', '8 × 10'];
  const THREADS = [1, 16, 32, 48, 64, 80];
  const D = {
    '1k': { name: '1K × 1K', med: [13.674, 3.152, 2.432, 2.789, 3.225, 4.835], avg: [13.620, 3.408, 2.427, 3.459, 3.384, 4.929] },
    '10k': { name: '10K × 10K', med: [475.168, 223.029, 202.526, 215.680, 217.939, 214.743], avg: [619.632, 226.864, 204.698, 214.686, 216.079, 217.883] },
    '20k': { name: '20K × 20K', med: [1742.417, 767.660, 769.175, 768.599, 770.003, 771.144], avg: [1743.667, 767.800, 770.819, 799.872, 769.780, 810.874] },
    '20kr': { name: '20K × 20K, reversed loops', med: [3983.262, 2193.993, 2136.186, 2019.599, 1995.982, 1960.781], avg: [3976.190, 2178.742, 2123.408, 2022.512, 2045.043, 1956.354] },
  };
  const state = { set: '1k', metric: 'time' };
  const rowsBox = root.querySelector('.chart-rows');
  const detail = root.querySelector('.chart-detail');
  const ms = (v) => (v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString('en')) + ' ms';
  let selected = null;

  const rows = CFG.map((c, i) => {
    const r = document.createElement('div');
    r.className = 'crow'; r.tabIndex = 0; r.setAttribute('role', 'listitem');
    const lab = document.createElement('span');
    lab.textContent = c;
    if (THREADS[i] > 16) { const f = document.createElement('span'); f.className = 'crow-flag'; f.textContent = '>16'; lab.appendChild(f); }
    const track = document.createElement('span'); track.className = 'crow-track';
    const fill = document.createElement('span'); fill.className = 'crow-fill'; track.appendChild(fill);
    const val = document.createElement('span'); val.className = 'crow-val';
    r.append(lab, track, val);
    const show = () => describe(i);
    r.addEventListener('mouseenter', show);
    r.addEventListener('focus', show);
    r.addEventListener('click', () => { selected = i; describe(i); });
    r.addEventListener('mouseleave', () => describe(selected));
    rowsBox.appendChild(r);
    return { r, fill, val };
  });

  const bestIndex = () => {
    const m = D[state.set].med;
    let b = 1;
    for (let i = 2; i < m.length; i++) if (m[i] < m[b]) b = i;
    return b;
  };

  function describe(i) {
    const d = D[state.set];
    if (i === null || i === undefined) i = bestIndex();
    rows.forEach((x, k) => x.r.classList.toggle('sel', k === i));
    const parts = [];
    parts.push(i === 0 ? `${d.name} · sequential, 1 thread` : `${d.name} · 8 ranks × ${CFG[i].split('× ')[1]} threads = ${THREADS[i]} threads`);
    parts.push(`median ${ms(d.med[i])}, average ${ms(d.avg[i])}`);
    if (i > 0) parts.push(`${(d.med[0] / d.med[i]).toFixed(2)}× faster than sequential`);
    if (state.set === '20kr') parts.push(`${(d.med[i] / D['20k'].med[i]).toFixed(2)}× slower than the normal loop order`);
    if (THREADS[i] > 16) parts.push('more threads than logical cores');
    detail.textContent = parts.join(' · ');
  }

  function render() {
    const d = D[state.set];
    const vals = d.med.map((v) => (state.metric === 'time' ? v : d.med[0] / v));
    const max = Math.max(...vals);
    const best = bestIndex();
    rows.forEach((x, i) => {
      x.fill.style.setProperty('--w', `${(vals[i] / max) * 100}%`);
      x.val.textContent = state.metric === 'time' ? ms(vals[i]) : vals[i].toFixed(2) + '×';
      x.r.classList.toggle('best', i === best);
    });
    selected = null;
    describe(null);
  }

  root.querySelectorAll('.seg').forEach((seg) => {
    const key = seg.dataset.key;
    const btns = seg.querySelectorAll('button');
    const mark = () => btns.forEach((b) => { const on = b.dataset.v === state[key]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    btns.forEach((b) => b.addEventListener('click', () => { state[key] = b.dataset.v; mark(); render(); }));
    mark();
  });
  render();
})();
