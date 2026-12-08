<script>
  import { onMount, untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { app, selectNote, setConfig } from '../lib/store.svelte.js';
  import { displayTitle, queryTerms, norm } from '../lib/util.js';

  let canvas = $state();
  let wrap = $state();
  let search = $state('');
  let showOrphans = $state(true);
  const hierarchy = $derived(app.config.showGraphHierarchy !== false);

  const PALETTE = ['#7c5cff', '#e0408a', '#1fb77a', '#ff8a3d', '#2f7cf6', '#e0b400', '#0ea5a4', '#b14de0', '#e0434b'];
  const COLOR_MAP = { coral: '#ff7b6b', peach: '#ffa25a', sand: '#e8c33a', mint: '#4cc77a', sage: '#3fbfae', fog: '#5aa7e8', storm: '#6f83e8', dusk: '#a27cf0', blossom: '#f06aa8', clay: '#c08a5e', chalk: '#9aa1ab' };

  let stats = $state({ n: 0, e: 0 });
  let nodes = [];
  let edges = [];
  let byId = new Map();
  let view = { x: 0, y: 0, k: 1 };
  let hover = null;
  let drag = null;
  let alpha = 1;
  let raf = 0;
  let size = { w: 800, h: 600, dpr: 1 };

  function rootOf(n) {
    let cur = n;
    const seen = new Set();
    while (cur?.parentId && app.notes[cur.parentId] && !seen.has(cur.parentId)) {
      seen.add(cur.parentId);
      cur = app.notes[cur.parentId];
    }
    return cur?.id;
  }

  function build() {
    const old = new Map(nodes.map((n) => [n.id, n]));
    const list = Object.values(app.notes).filter((n) => !n.trashedAt && !n.isTemplate);
    const ids = new Set(list.map((n) => n.id));
    const e = [];
    const deg = new Map();
    const add = (a, b, kind) => {
      if (!ids.has(a) || !ids.has(b) || a === b) return;
      e.push({ a, b, kind });
      deg.set(a, (deg.get(a) || 0) + 1);
      deg.set(b, (deg.get(b) || 0) + 1);
    };
    for (const n of list) {
      for (const l of n.links || []) add(n.id, l, 'link');
      if (hierarchy && n.parentId) add(n.parentId, n.id, 'tree');
    }
    const roots = [...new Set(list.map(rootOf))];
    const ns = list
      .filter((n) => showOrphans || deg.get(n.id))
      .map((n, i) => {
        const o = old.get(n.id);
        const ang = (i / Math.max(1, list.length)) * Math.PI * 2;
        const r = 60 + Math.sqrt(list.length) * 22;
        return {
          id: n.id,
          title: displayTitle(n),
          icon: n.icon,
          x: o?.x ?? Math.cos(ang) * r * (0.6 + Math.random() * 0.4),
          y: o?.y ?? Math.sin(ang) * r * (0.6 + Math.random() * 0.4),
          vx: 0,
          vy: 0,
          deg: deg.get(n.id) || 0,
          color: COLOR_MAP[n.color] || PALETTE[roots.indexOf(rootOf(n)) % PALETTE.length],
          match: true,
        };
      });
    nodes = ns;
    byId = new Map(ns.map((n) => [n.id, n]));
    edges = e.filter((x) => byId.has(x.a) && byId.has(x.b));
    stats = { n: nodes.length, e: edges.length };
    applySearch();
    alpha = 1;
    kick();
  }

  function applySearch() {
    const terms = queryTerms(search);
    for (const n of nodes) n.match = !terms.length || terms.every((t) => norm(n.title).includes(t));
    kick();
  }

  function step() {
    const n = nodes.length;
    const rep = 900;
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 > 160000) continue;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const f = (rep / d2) * alpha;
        a.vx += dx * f; a.vy += dy * f;
        b.vx -= dx * f; b.vy -= dy * f;
      }
    }
    for (const e of edges) {
      const a = byId.get(e.a);
      const b = byId.get(e.b);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const target = e.kind === 'tree' ? 70 : 90;
      const f = ((d - target) / d) * 0.04 * alpha;
      a.vx += dx * f; a.vy += dy * f;
      b.vx -= dx * f; b.vy -= dy * f;
    }
    for (const p of nodes) {
      p.vx -= p.x * 0.004 * alpha;
      p.vy -= p.y * 0.004 * alpha;
      if (p === drag?.node) { p.vx = p.vy = 0; continue; }
      p.vx *= 0.6; p.vy *= 0.6;
      p.x += p.vx; p.y += p.vy;
    }
    alpha = Math.max(0, alpha * 0.985 - 0.0005);
  }

  function radius(p) {
    return 4 + Math.min(10, Math.sqrt(p.deg) * 2.2);
  }

  function draw() {
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const css = getComputedStyle(document.documentElement);
    const text = css.getPropertyValue('--text').trim();
    const text3 = css.getPropertyValue('--text-3').trim();
    const accent = css.getPropertyValue('--accent').trim();
    const dark = app.dark;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.translate(size.w / 2 + view.x, size.h / 2 + view.y);
    ctx.scale(view.k, view.k);

    const focus = hover ? new Set([hover.id, ...edges.filter((e) => e.a === hover.id || e.b === hover.id).flatMap((e) => [e.a, e.b])]) : null;
    for (const e of edges) {
      const a = byId.get(e.a);
      const b = byId.get(e.b);
      const on = focus && focus.has(e.a) && focus.has(e.b) && (e.a === hover.id || e.b === hover.id);
      ctx.strokeStyle = on ? accent : dark ? 'rgba(255,255,255,0.13)' : 'rgba(20,16,40,0.13)';
      ctx.lineWidth = (on ? 1.8 : 1) / Math.sqrt(view.k);
      if (e.kind === 'tree') ctx.setLineDash([4 / view.k, 4 / view.k]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    for (const p of nodes) {
      const dim = (focus && !focus.has(p.id)) || !p.match;
      ctx.globalAlpha = dim ? 0.2 : 1;
      const r = radius(p);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      if (p.id === app.selectedId || p === hover) {
        ctx.lineWidth = 2.5 / view.k;
        ctx.strokeStyle = text;
        ctx.stroke();
      }
      const showLabel = view.k > 0.75 || p === hover || (focus && focus.has(p.id)) || p.deg > 5;
      if (showLabel && !dim) {
        ctx.font = `${p === hover ? 600 : 500} ${12 / Math.max(0.6, Math.min(view.k, 1.6))}px "Segoe UI Variable Text", "Segoe UI", sans-serif`;
        ctx.fillStyle = p === hover ? text : text3;
        ctx.textAlign = 'center';
        const label = (p.icon ? p.icon + ' ' : '') + (p.title.length > 34 ? p.title.slice(0, 32) + '…' : p.title);
        ctx.fillText(label, p.x, p.y + r + 13 / Math.max(0.6, Math.min(view.k, 1.6)));
      }
    }
    ctx.globalAlpha = 1;
  }

  function loop() {
    raf = 0;
    if (alpha > 0.002 || drag) step();
    draw();
    if (alpha > 0.002 || drag) raf = requestAnimationFrame(loop);
  }
  function kick() {
    if (!raf) raf = requestAnimationFrame(loop);
  }

  function toWorld(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - size.w / 2 - view.x) / view.k, y: (e.clientY - r.top - size.h / 2 - view.y) / view.k };
  }
  function hit(e) {
    const w = toWorld(e);
    let best = null;
    let bd = Infinity;
    for (const p of nodes) {
      const d = (p.x - w.x) ** 2 + (p.y - w.y) ** 2;
      const r = radius(p) + 4 / view.k;
      if (d < r * r && d < bd) { best = p; bd = d; }
    }
    return best;
  }

  function onDown(e) {
    const p = hit(e);
    drag = { node: p, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, moved: false };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
    if (p) { alpha = Math.max(alpha, 0.3); kick(); }
  }
  function onMove(e) {
    if (drag) {
      const dx = e.clientX - drag.sx;
      const dy = e.clientY - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.node) {
        const w = toWorld(e);
        drag.node.x = w.x;
        drag.node.y = w.y;
        alpha = Math.max(alpha, 0.2);
      } else {
        view.x = drag.vx + dx;
        view.y = drag.vy + dy;
      }
      kick();
      return;
    }
    const p = hit(e);
    if (p !== hover) {
      hover = p;
      canvas.style.cursor = p ? 'pointer' : 'grab';
      kick();
    }
  }
  function onUp(e) {
    const d = drag;
    drag = null;
    canvas.classList.remove('dragging');
    if (d && !d.moved && d.node) {
      app.view = 'all';
      selectNote(d.node.id);
    }
  }
  function onWheel(e) {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left - size.w / 2;
    const my = e.clientY - r.top - size.h / 2;
    const k = Math.min(4, Math.max(0.15, view.k * Math.exp(-e.deltaY * 0.0015)));
    view.x = mx - ((mx - view.x) * k) / view.k;
    view.y = my - ((my - view.y) * k) / view.k;
    view.k = k;
    kick();
  }
  function fit() {
    if (!nodes.length) return;
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    const w = Math.max(...xs) - Math.min(...xs) + 120;
    const h = Math.max(...ys) - Math.min(...ys) + 120;
    view.k = Math.min(2, Math.max(0.15, Math.min(size.w / w, size.h / h)));
    view.x = -((Math.max(...xs) + Math.min(...xs)) / 2) * view.k;
    view.y = -((Math.max(...ys) + Math.min(...ys)) / 2) * view.k;
    kick();
  }

  onMount(() => {
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      size = { w: r.width, h: r.height, dpr: window.devicePixelRatio || 1 };
      canvas.width = r.width * size.dpr;
      canvas.height = r.height * size.dpr;
      kick();
    });
    ro.observe(wrap);
    setTimeout(fit, 1600);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  });

  $effect(() => {
    // Rebuild when notes, links or options change.
    app.notes;
    Object.values(app.notes).forEach((n) => (n.links, n.parentId, n.title, n.color, n.trashedAt));
    hierarchy;
    showOrphans;
    untrack(build);
  });
  $effect(() => {
    search;
    untrack(applySearch);
  });
  $effect(() => {
    app.dark;
    app.config.accent;
    untrack(kick);
  });
</script>

<div class="view-pane">
  <div class="view-head">
    <h2><span class="nav-ic ic-graph" style="width:34px;height:34px;border-radius:10px"><Icon name="graph" size={20} stroke={1.9} /></span> Graph</h2>
    <span class="muted" style="padding-bottom:6px">{stats.n} notes · {stats.e} connections</span>
    <span class="spacer"></span>
    <div class="search-box" style="max-width:220px"><Icon name="search" size={15} /><input class="input" placeholder="Find in graph" bind:value={search} /></div>
    <label class="row" style="font-size:13px" title="Show notes with no connections"><span class="switch"><input type="checkbox" bind:checked={showOrphans} /><span></span></span> Unlinked</label>
    <label class="row" style="font-size:13px" title="Connect pages to their sub-pages"><span class="switch"><input type="checkbox" checked={hierarchy} onchange={(e) => setConfig({ showGraphHierarchy: e.currentTarget.checked })} /><span></span></span> Pages</label>
    <button class="btn small" onclick={fit}>Fit</button>
  </div>
  <div class="graph-wrap" bind:this={wrap}>
    <canvas bind:this={canvas} onpointerdown={onDown} onpointermove={onMove} onpointerup={onUp} onwheel={onWheel} onpointerleave={() => { hover = null; kick(); }}></canvas>
    <div class="graph-legend">
      <span>Drag to move · scroll to zoom · click a dot to open</span>
      <span class="muted">— link</span><span class="muted">- - page</span>
    </div>
  </div>
</div>
