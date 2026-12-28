'use strict';

(() => {
  const NS = 'http://www.w3.org/2000/svg';

  // ---- small helpers ------------------------------------------------------

  function h(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid);
    return e;
  }

  function s(tag, attrs = {}, ...kids) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, v);
    for (const kid of kids.flat(Infinity)) if (kid) e.append(kid);
    return e;
  }

  const $ = (sel) => document.querySelector(sel);
  const setChildren = (parent, ...kids) => parent.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  const fmt = (n) => String(Number(Number(n).toFixed(2)));
  const round1 = (v) => Math.round(v * 10) / 10;
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const normDeg = (d) => ((d % 360) + 360) % 360;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const NAME = /^[A-Za-z_](?:[A-Za-z0-9_ ]*[A-Za-z0-9_])?$/;

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  };

  async function api(path, opts = {}) {
    const res = await fetch(`/api${path}`, {
      method: opts.method || 'GET',
      headers: { 'X-Pathviz': '1', 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      keepalive: !!opts.keepalive,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }

  // Asks before something is lost. Resolves to whether the person went ahead.
  function ask(title, text, yes) {
    const dialog = $('#confirm');
    return new Promise((resolve) => {
      setChildren(dialog, h('h2', { text: title }), h('p', { class: 'muted', text }),
        h('div', { class: 'actions' },
          h('button', { type: 'button', autofocus: true, onclick: () => dialog.close(), text: 'Cancel' }),
          h('button', { type: 'button', class: 'primary danger', onclick: () => dialog.close('yes'), text: yes })));
      dialog.returnValue = '';
      dialog.onclose = () => resolve(dialog.returnValue === 'yes');
      dialog.showModal();
    });
  }

  const outside = (dialog, e) => {
    const r = dialog.getBoundingClientRect();
    return e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };

  // ---- file format --------------------------------------------------------
  // The editor's model and the JSON on disk (see lib/format.js) differ only in field names.

  const cmdIn = (name) => ({ type: 'command', value: name });
  const eventIn = (e) => (e.type === 'marker' ? { type: 'marker', at: e.at, command: cmdIn(e.command) } : { ...e });
  const eventOut = (e) => (e.type === 'marker' ? { type: 'marker', at: e.at, command: e.command.value } : { ...e });

  const fromFile = (a) => ({
    locked: a.locked,
    issues: a.issues,
    points: a.points.map((p) => ({ name: p.name, x: p.x, y: p.y, h: p.heading })),
    paths: a.paths.map((p) => ({
      name: p.name, kind: p.points.length > 2 ? 'curve' : 'line', pts: p.points, heading: p.heading,
      ...(p.headingTargets && { headings: p.headingTargets.map((t) => ({ at: t.at, deg: t.degrees })) }),
    })),
    routine: {
      locked: a.locked,
      steps: a.steps.map((st) => (st.type === 'path' ? { type: 'path', path: st.name, events: st.events.map(eventIn) }
        : st.type === 'command' ? cmdIn(st.name) : { ...st })),
    },
  });

  // A step just added from the + menu has nothing chosen yet. It stays in the editor, and is saved
  // and played once it is filled in.
  const isSet = (st) => (st.type === 'path' ? !!st.path : st.type === 'command' ? !!st.value : st.seconds != null);

  const toFile = (m) => ({
    points: m.points.map((p) => ({ name: p.name, x: p.x, y: p.y, heading: p.h })),
    paths: m.paths.map((p) => ({
      name: p.name, points: p.pts, heading: p.heading,
      headingTargets: (p.headings || []).map((t) => ({ at: t.at, degrees: t.deg })),
    })),
    steps: m.routine.steps.filter(isSet).map((st) => (st.type === 'path' ? { type: 'path', name: st.path, events: st.events.map(eventOut) }
      : st.type === 'command' ? { type: 'command', name: st.value } : { ...st })),
  });

  // ---- state --------------------------------------------------------------

  const S = {
    config: null,
    files: [],
    file: null, // the auto being edited; null shows the page with all of them
    model: null,
    selection: null, // { type: 'path' | 'point', name }
    hover: null,
    mode: 'select', // or 'add'
    undo: [],
    redo: [],
    robot: { w: 18, l: 18 },
    addMenu: false, // the routine's + menu is open
    cursor: null,
    drag: null,
    saving: false,
    saveTimer: null,
    status: { text: '', error: false },
    rename: null, // { from, name, error } while an auto's name is a text box
    newFile: null, // { copyOf, name, error } while a new auto is being named
    offline: false,
    rev: 0,
    selStep: null,
  };

  const readonly = () => !S.model || S.model.locked;
  const size = () => S.config.settings.fieldSize;
  const flipY = (y) => size() - y;

  const point = (name, m = S.model) => m.points.find((p) => p.name === name);
  const pathNamed = (name, m = S.model) => m.paths.find((p) => p.name === name);

  function roles(name, m = S.model) {
    const out = [];
    for (const p of m.paths) {
      const idx = p.pts.indexOf(name);
      if (idx < 0 && !headingRefs(p).includes(name)) continue;
      out.push({ path: p, interior: idx > 0 && idx < p.pts.length - 1, endpoint: idx === 0 || idx === p.pts.length - 1, heading: headingRefs(p).includes(name) });
    }
    return out;
  }

  function headingRefs(p) {
    const hd = p.heading || {};
    return [hd.from, hd.to, hd.point].filter(Boolean);
  }

  const isControl = (name) => {
    const r = roles(name);
    return r.length > 0 && r.every((x) => x.interior && !x.heading);
  };

  // ---- status / saving ----------------------------------------------------

  function setStatus(text, error = false) {
    S.status = { text, error };
    const el = $('#status');
    el.textContent = text;
    el.classList.toggle('error', error);
  }

  let flashTimer = null;
  function flash(text, error = false) {
    setStatus(text, error);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => setStatus(S.saving ? 'Saving…' : ''), 2200);
  }

  function scheduleSave() {
    if (readonly()) return;
    S.saving = true;
    S.rev++;
    setStatus(S.offline ? 'Not saved' : 'Saving…', S.offline);
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(save, 250);
  }

  async function save() {
    clearTimeout(S.saveTimer);
    if (!S.saving || !S.model) return;
    const rev = S.rev;
    try {
      await api(`/autos/${encodeURIComponent(S.file)}`, { method: 'PUT', keepalive: true, body: { ...toFile(S.model), root: S.config.project.root } });
      setOffline(false);
      if (S.rev === rev) { S.saving = false; setStatus('Saved'); }
    } catch (e) {
      if (e instanceof TypeError) {
        // Server not reachable: keep the edits and keep trying.
        setOffline(true);
        S.saveTimer = setTimeout(save, 2000);
      } else {
        S.saving = false;
        setStatus(e.message, true);
      }
    }
  }

  function setOffline(flag) {
    if (S.offline === flag) return;
    S.offline = flag;
    setStatus(flag ? (S.saving ? 'Not saved' : 'Offline') : S.saving ? 'Saving…' : '', flag);
    renderChrome();
  }

  // ---- model edits --------------------------------------------------------

  const snapshot = () => JSON.stringify({ points: S.model.points, paths: S.model.paths, steps: S.model.routine.steps });

  function pushUndo() {
    S.undo.push(snapshot());
    if (S.undo.length > 100) S.undo.shift();
    S.redo = [];
  }

  function restore(json) {
    const { points, paths, steps } = JSON.parse(json);
    S.model.points = points;
    S.model.paths = paths;
    S.model.routine.steps = steps;
    if (S.selection) {
      const list = S.selection.type === 'path' ? paths : points;
      if (!list.some((x) => x.name === S.selection.name)) S.selection = null;
    }
  }

  function undo() {
    if (!S.undo.length || readonly()) return;
    S.redo.push(snapshot());
    restore(S.undo.pop());
    changed();
  }

  function redo() {
    if (!S.redo.length || readonly()) return;
    S.undo.push(snapshot());
    restore(S.redo.pop());
    changed();
  }

  function edit(fn) {
    if (readonly()) return;
    pushUndo();
    fn(S.model);
    changed();
  }

  function changed() {
    scheduleSave();
    renderAll();
  }

  function uniqueName(base, start) {
    const taken = new Set([...S.model.points, ...S.model.paths].map((x) => x.name));
    let i = Math.max(1, start);
    while (taken.has(`${base}${i}`)) i++;
    return `${base}${i}`;
  }

  const isStart = (name) => /^start$/i.test(name);

  // The point a new segment starts from: where the last path ended.
  function endpoint(m) {
    const last = m.paths[m.paths.length - 1];
    if (last) return point(last.pts[last.pts.length - 1], m);
    return m.points.find((p) => isStart(p.name)) || m.points[0];
  }

  function addSegment(existing, x, y) {
    edit((m) => {
      const from = endpoint(m);
      if (!from) {
        const name = 'Start';
        m.points.push({ name, x, y, h: 90 });
        fitPoint(point(name, m));
        S.selection = { type: 'point', name };
        return;
      }
      let to = existing;
      if (!to) {
        to = uniqueName('Point ', m.points.length);
        m.points.push({ name: to, x, y, h: from.h });
        fitPoint(point(to, m));
      }
      if (to === from.name) return;
      const name = uniqueName('Path ', m.paths.length + 1);
      m.paths.push({ name, kind: 'line', pts: [from.name, to], heading: { mode: 'linear', from: from.name, to } });
      if (m.routine && !m.routine.locked) {
        const blank = m.routine.steps.find((st) => st.type === 'path' && !st.path);
        if (blank) blank.path = name; else m.routine.steps.push({ type: 'path', path: name, events: [] });
      }
      S.selection = { type: 'path', name };
    });
  }

  // Everything that uses one point uses the other instead.
  function swapPoint(m, from, to) {
    for (const p of m.paths) {
      p.pts = p.pts.map((n) => (n === from ? to : n));
      for (const k of ['from', 'to', 'point']) if (p.heading && p.heading[k] === from) p.heading[k] = to;
    }
    m.points = m.points.filter((p) => p.name !== from);
  }

  // The path ends at a point, grouped by visit: a path and the one that drives on from it stay
  // together. With a single visit, its ends are listed one by one.
  function visits(name, m = S.model) {
    const groups = [];
    for (const path of m.paths) {
      if (path.pts[0] === name) groups.push([{ path, end: 'start' }]);
      if (path.pts[path.pts.length - 1] === name) groups.push([{ path, end: 'end' }]);
    }
    const ends = groups.flat();
    const driven = m.routine.steps.filter((st) => st.type === 'path' && st.path).map((st) => pathNamed(st.path, m));
    const link = (list, when = () => true) => list.slice(1).forEach((next, i) => {
      if (!when(list[i], next)) return;
      const a = groups.find((g) => g.some((x) => x.path === list[i] && x.end === 'end'));
      const b = groups.find((g) => g.some((x) => x.path === next && x.end === 'start'));
      if (a && b && a !== b) { a.push(...b); groups.splice(groups.indexOf(b), 1); }
    });
    link(driven);
    link(m.paths, (a, b) => !driven.includes(a) || !driven.includes(b));
    return groups.length > 1 ? groups : ends.map((x) => [x]);
  }

  // Gives these path ends a point of their own, in the same place, ready to be dragged away.
  function detach(name, ends) {
    edit((m) => {
      const copy = uniqueName('Point ', m.points.length);
      m.points.push({ ...point(name, m), name: copy });
      for (const { path, end } of ends) {
        path.pts[end === 'start' ? 0 : path.pts.length - 1] = copy;
        const hd = path.heading, key = end === 'start' ? 'from' : 'to';
        if (hd[key] === name) hd[key] = copy;
        if (hd.point === name) hd.point = copy;
      }
      S.selection = { type: 'point', name: copy };
    });
    flash('Detached. Drag it where you want it');
  }

  function renamePath(oldName, newName) {
    edit((m) => {
      pathNamed(oldName, m).name = newName;
      if (m.routine) for (const st of m.routine.steps) if (st.path === oldName) st.path = newName;
      if (S.selection?.type === 'path') S.selection.name = newName;
    });
  }

  // Points only exist as part of a path. With no paths left, one stays to draw on from.
  function dropOrphans(m, names) {
    for (const n of names) {
      if (!roles(n, m).length && (m.paths.length || n !== names[0])) m.points = m.points.filter((p) => p.name !== n);
    }
  }

  async function deletePath(name) {
    const uses = S.model.routine.steps.filter((st) => st.path === name).length;
    if (!await ask(`Delete ${name}?`, uses ? `It's also taken out of the routine${uses > 1 ? `, where it's used ${uses} times` : ''}.` : 'It isn\'t used in the routine.', 'Delete path')) return;
    edit((m) => {
      const p = pathNamed(name, m);
      if (!p) return;
      m.paths = m.paths.filter((x) => x !== p);
      if (m.routine && !m.routine.locked) m.routine.steps = m.routine.steps.filter((st) => st.path !== name);
      dropOrphans(m, p.pts);
      S.selection = null;
      S.selStep = null;
    });
  }

  const syncKind = (p) => { p.kind = p.pts.length > 2 ? 'curve' : 'line'; };

  function deletePoint(name) {
    const r = roles(name);
    if (!r.every((x) => x.interior && !x.heading)) {
      flash(`This is part of ${r.map((x) => x.path.name).join(', ')}. Delete the path instead`, true);
      return;
    }
    edit((m) => {
      for (const x of r) {
        const path = pathNamed(x.path.name, m);
        path.pts = path.pts.filter((n) => n !== name);
        syncKind(path);
      }
      m.points = m.points.filter((p) => p.name !== name);
      // Go back to the point's path, unless a path is selected already.
      if (S.selection?.type === 'point') S.selection = r.length ? { type: 'path', name: r[0].path.name } : null;
    });
  }

  // Pedro curves are Bezier curves through [start, ...controls, end]: any path
  // can take control points, and one with none is a straight line.
  function insertControl(m, p, index, x, y) {
    const name = uniqueName(`${p.name.replaceAll(' ', '')}Control`, 1);
    m.points.push({ name, x: clamp(round1(x), 0, size()), y: clamp(round1(y), 0, size()), h: 0 });
    p.pts.splice(index, 0, name);
    syncKind(p);
    return name;
  }

  // From the inspector: halfway along the last span, pushed sideways so the bend shows.
  function addControlToSelected() {
    edit((m) => {
      const p = pathNamed(S.selection.name, m);
      const a = point(p.pts[p.pts.length - 2], m), b = point(p.pts[p.pts.length - 1], m);
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      insertControl(m, p, p.pts.length - 1, (a.x + b.x) / 2 - (dy / len) * 8, (a.y + b.y) / 2 + (dx / len) * 8);
    });
  }

  // From the field (double-click a path): where you clicked, ordered along the path.
  function addControlAt(pathName, q) {
    edit((m) => {
      const p = pathNamed(pathName, m);
      const list = samples(m, p);
      let best = 0, bestD = Infinity;
      list.forEach((s2, i) => { const d = Math.hypot(s2.x - q.x, s2.y - q.y); if (d < bestD) { bestD = d; best = i; } });
      const controls = p.pts.length - 2;
      const index = 1 + Math.round((best / (list.length - 1)) * controls);
      const name = insertControl(m, p, clamp(index, 1, p.pts.length - 1), q.x, q.y);
      S.selection = { type: 'point', name };
    });
  }

  // The editor only offers linear headings. Files can hold other kinds, which this replaces.
  function makeHeadingLinear(path) {
    edit((m) => {
      const p = pathNamed(path, m);
      p.heading = { mode: 'linear', from: p.pts[0], to: p.pts[p.pts.length - 1] };
    });
  }

  // ---- geometry -----------------------------------------------------------

  function bezier(pts, n = 64) {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      let a = pts.map((p) => [p.x, p.y]);
      while (a.length > 1) {
        const prev = a;
        a = prev.slice(1).map((q, j) => [prev[j][0] + (q[0] - prev[j][0]) * t, prev[j][1] + (q[1] - prev[j][1]) * t]);
      }
      out.push({ x: a[0][0], y: a[0][1] });
    }
    return out;
  }

  function samples(m, p, n = 64) {
    const pts = p.pts.map((name) => point(name, m));
    if (pts.some((q) => !q)) return null;
    return pts.length > 2 ? bezier(pts, n) : pts;
  }

  function clientToField(e, svg = $('#field')) {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse());
    return { x: q.x, y: size() - q.y };
  }

  // The robot from above: its outline, with a dot on the middle of its front edge (local +x, so
  // rotate the group by the heading). grab: attributes that make the dot draggable.
  function robotShape(kind, grab) {
    const { w, l } = S.robot;
    return s('g', { class: `robot ${kind}` },
      s('rect', { class: 'robot-box', x: -l / 2, y: -w / 2, width: l, height: w, rx: Math.min(l, w) * 0.1 }),
      s('circle', { class: 'robot-dot', cx: l / 2, r: 1.1 }),
      grab && s('circle', { class: 'robot-grab', cx: l / 2, r: 2.6, ...grab }));
  }

  // Where the robot is and which way it faces at both ends of the selected path.
  function drawEnds(p) {
    const geo = p && geometry(p);
    if (!geo || !geo.len) return;
    const driven = PL.timeline && PL.timeline.segs.find((x) => x.path === p);
    const seg = { ...geo, path: p, entering: driven ? driven.entering : rad(point(p.pts[0]).h) };
    for (const [kind, f] of [['start', 0], ['end', 1]]) {
      const q = posAt(seg, f);
      layers.events.append(s('g', { transform: `translate(${q.x},${flipY(q.y)}) rotate(${-deg(headingAt(seg, f))})` }, robotShape(kind)));
    }
  }

  // ---- field rendering ----------------------------------------------------

  const layers = {};

  function buildField() {
    const svg = $('#field');
    const n = size();
    svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
    layers.image = s('image', { x: 0, y: 0, width: n, height: n, preserveAspectRatio: 'none' });
    layers.hits = s('g', { 'pointer-events': 'none' });
    layers.paths = s('g');
    layers.points = s('g');
    layers.events = s('g');
    layers.robot = s('g', { 'pointer-events': 'none' });
    layers.overlay = s('g');
    svg.replaceChildren(layers.image, layers.hits, layers.paths, layers.points, layers.events, layers.robot, layers.overlay);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const setImage = () => layers.image.setAttribute('href', `fields/biobuzz-${dark.matches ? 'dark' : 'light'}.webp`);
    setImage();
    dark.onchange = setImage;
  }

  function renderField() {
    const m = S.model;
    for (const k of ['hits', 'paths', 'points', 'events']) layers[k].replaceChildren();
    if (!m) return;

    drawHits();
    const sel = S.selection;
    // A selected pose lights up every path that moves with it.
    const joined = new Set(sel?.type === 'point' && !isControl(sel.name) ? visits(sel.name).flat().map((x) => x.path) : []);
    const ordered = [...m.paths].sort((a, b) => (sel?.type === 'path' && sel.name === a.name ? 1 : 0) - (sel?.type === 'path' && sel.name === b.name ? 1 : 0));
    for (const p of ordered) {
      const list = samples(m, p);
      if (!list) continue;
      const isSel = sel?.type === 'path' && sel.name === p.name;
      const pts = list.map((q) => `${q.x},${flipY(q.y)}`).join(' ');
      const mid = list[Math.floor(list.length / 2)];
      const g = s('g', { class: `path${isSel ? ' sel' : joined.has(p) ? ' joined' : ''}`, 'data-path': p.name },
        s('polyline', { class: 'hit', points: pts }),
        s('polyline', { class: 'line', points: pts }),
        // Only the selected path is named; the rest stay clean.
        isSel && s('text', { class: 'label path-label', x: mid.x + 1.8, y: flipY(mid.y) - 1.8, 'text-anchor': 'start', 'pointer-events': 'none' }, document.createTextNode(p.name)));
      layers.paths.append(g);
    }

    // The control polygon only appears while one of the path's control points is being edited.
    const hulls = new Set();
    if (sel?.type === 'point') roles(sel.name).filter((r) => r.interior).forEach((r) => hulls.add(r.path.name));
    for (const name of hulls) {
      const p = pathNamed(name);
      if (p && p.pts.length > 2) {
        layers.paths.append(s('polyline', { class: 'hull', points: p.pts.map((n) => point(n)).map((q) => `${q.x},${flipY(q.y)}`).join(' '), 'pointer-events': 'none' }));
      }
    }

    const evStep = stepForSelection();
    if (sel?.type === 'path') drawEnds(pathNamed(sel.name));
    if (evStep && sel?.type === 'path') drawEvents(pathNamed(sel.name), evStep);
    if (sel?.type === 'path') drawHeadingTargets(pathNamed(sel.name));

    // Every pose keeps its dot, unlabeled. Control points only show for the
    // selected path, or the path of the selected control point.
    const shownPaths = new Set(sel?.type === 'path' ? [sel.name] : []);
    if (sel?.type === 'point') roles(sel.name).filter((r) => r.interior).forEach((r) => shownPaths.add(r.path.name));
    const isShown = (p, ctrl) => {
      if (sel?.type === 'point' && sel.name === p.name) return true;
      if (ctrl) return roles(p.name).some((r) => shownPaths.has(r.path.name));
      return true;
    };

    // The selected one goes on top, so a point just detached is the one that gets dragged.
    const picked = (p) => (sel?.type === 'point' && sel.name === p.name ? 1 : 0);
    for (const p of [...m.points].sort((a, b) => picked(a) - picked(b))) {
      const ctrl = isControl(p.name);
      if (!isShown(p, ctrl)) continue;
      const isSel = sel?.type === 'point' && sel.name === p.name;
      const g = s('g', { class: `pt${ctrl ? ' control' : ''}${isSel ? ' sel' : ''}`, 'data-point': p.name, transform: `translate(${p.x},${flipY(p.y)})` });
      g.append(s('circle', { class: 'grab', r: 3.2 }));
      g.append(ctrl
        ? s('rect', { class: 'dot', x: -1.2, y: -1.2, width: 2.4, height: 2.4 })
        : s('circle', { class: 'dot', r: 1.6 }));
      layers.points.append(g);
    }
    renderOverlay();
  }

  // Markers (map pins, the tip on the path) and speed zones (a heavier stretch with a cap at each end) for the
  // selected path's routine step. The caps and pins drag along the path.
  function drawEvents(p, step) {
    const geo = p && geometry(p);
    if (!geo || !geo.len) return;
    const at = (q) => `translate(${q.x},${flipY(q.y)})`;
    step.events.forEach((e, i) => {
      if (e.type === 'zone') {
        const pts = slice(geo, e.from, e.to);
        const mid = posAt(geo, (e.from + e.to) / 2);
        layers.events.append(
          s('polyline', { class: 'zone', points: pts.map((q) => `${q.x},${flipY(q.y)}`).join(' '), 'pointer-events': 'none' }),
          s('text', { class: 'label zone-label', x: mid.x + 1.8, y: flipY(mid.y) + 4.2, 'pointer-events': 'none' }, document.createTextNode(`${Math.round(e.speed * 100)}%`)));
        for (const part of ['from', 'to']) {
          layers.events.append(s('g', { class: 'zone-end', 'data-event': i, 'data-part': part, transform: at(posAt(geo, e[part])) },
            s('circle', { class: 'grab', r: 3 }), s('rect', { class: 'cap', x: -1, y: -1, width: 2, height: 2 })));
        }
      } else {
        layers.events.append(s('g', { class: 'marker', 'data-event': i, 'data-part': 'at', transform: at(posAt(geo, e.at)) },
          s('rect', { class: 'grab', x: -3.6, y: -9.6, width: 7.2, height: 10.8 }),
          s('path', { class: 'pin', d: 'M0 0C-.5 -2.2 -2.8 -3.6 -2.8 -6.1A2.8 2.8 0 1 1 2.8 -6.1C2.8 -3.6 .5 -2.2 0 0Z' }),
          s('circle', { class: 'pin-hole', cy: -6.1, r: 1.05 }),
          s('text', { class: 'label', x: 3.8, y: -5 }, document.createTextNode(e.command.value))));
      }
    });
  }

  // Heading targets of the selected path: a ghost robot facing the target heading, set on the path
  // where it applies. Drag the ghost along the path to move it, and its front dot to turn it.
  function drawHeadingTargets(p) {
    const targets = p && p.headings;
    if (!targets || !targets.length || (p.heading || {}).mode === 'default') return;
    const geo = geometry(p);
    if (!geo || !geo.len) return;
    targets.forEach((t, i) => {
      const pos = posAt(geo, t.at);
      const y = flipY(pos.y);
      layers.events.append(s('g', { class: 'hint', transform: `translate(${pos.x},${y})` },
        s('g', { transform: `rotate(${-t.deg})` }, robotShape('target', { 'data-hhandle': i })),
        s('circle', { class: 'htarget-grab', 'data-htarget': i, r: 3.4 }),
        s('circle', { class: 'htarget-dot', r: 1.5, 'pointer-events': 'none' })));
    });
  }

  function renderOverlay() {
    layers.overlay.replaceChildren();
    const m = S.model;
    if (!m) return;
    const focus = S.selection?.type === 'point' ? S.selection.name : S.hover;
    const p = focus && point(focus);
    if (p && !isControl(p.name)) {
      const y = flipY(p.y);
      const turn = S.selection?.type === 'point' && !readonly() && { 'data-handle': p.name };
      layers.overlay.append(s('g', { transform: `translate(${p.x},${y}) rotate(${-p.h})` }, robotShape('', turn)));
    }
    const spot = S.drag?.join ? point(S.drag.join) : S.mode === 'add' && S.cursor?.join ? S.cursor : null;
    if (spot) layers.overlay.append(s('circle', { class: 'join', cx: spot.x, cy: flipY(spot.y), r: 3 }));
    for (const g of S.guides || []) {
      const n = size();
      layers.overlay.append(g.axis === 'x'
        ? s('line', { class: 'guide', x1: g.v, y1: 0, x2: g.v, y2: n })
        : s('line', { class: 'guide', x1: 0, y1: flipY(g.v), x2: n, y2: flipY(g.v) }));
    }
    if (S.mode === 'add' && S.cursor) {
      const from = endpoint(m);
      if (from) layers.overlay.append(s('line', { class: 'preview', x1: from.x, y1: flipY(from.y), x2: S.cursor.x, y2: flipY(S.cursor.y) }));
    }
  }

  // ---- pointer interaction ------------------------------------------------

  // Robot poses keep the whole rotated robot inside the field; control points
  // are not poses, so only their center is bounded.
  const extent = (h) => {
    const c = Math.abs(Math.cos(rad(h))), n = Math.abs(Math.sin(rad(h)));
    const { w, l } = S.robot;
    return { x: Math.ceil((c * l + n * w) * 5) / 10, y: Math.ceil((n * l + c * w) * 5) / 10 };
  };
  const fitPoint = (p) => {
    const e = isControl(p.name) ? { x: 0, y: 0 } : extent(p.h);
    p.x = clamp(p.x, Math.min(e.x, size() / 2), Math.max(size() - e.x, size() / 2));
    p.y = clamp(p.y, Math.min(e.y, size() / 2), Math.max(size() - e.y, size() / 2));
  };

  // Smart guides: while placing or dragging a point it pulls toward lines shared with the other
  // points (same x or y, so a path can go dead straight), the field's center lines, and the walls.
  // The pull is gentle (GUIDE_PULL inches) and holding Alt turns it off.
  const GUIDE_PULL = 1.5;
  const snapPoint = (q, e, skip) => {
    const f = e.shiftKey ? Math.round : round1;
    const out = { x: clamp(f(q.x), 0, size()), y: clamp(f(q.y), 0, size()) };
    S.guides = [];
    if (e.altKey) return out;

    const dragged = skip && point(skip);
    const ext = dragged && !isControl(skip) ? extent(dragged.h) : { x: 0, y: 0 };
    const cands = { x: [], y: [] };
    for (const p of S.model.points) {
      if (p.name === skip) continue;
      cands.x.push({ v: p.x, from: p });
      cands.y.push({ v: p.y, from: p });
    }
    cands.x.push({ v: size() / 2 }, { v: ext.x }, { v: size() - ext.x });
    cands.y.push({ v: size() / 2 }, { v: ext.y }, { v: size() - ext.y });

    for (const axis of ['x', 'y']) {
      let best = null;
      for (const c of cands[axis]) {
        const d = Math.abs(c.v - q[axis]);
        if (d <= GUIDE_PULL && (!best || d < best.d)) best = { ...c, d };
      }
      if (best) {
        out[axis] = best.v;
        S.guides.push({ axis, v: best.v, from: best.from });
      }
    }
    // The pull can have moved the point; guides must still reach the points they came from.
    return out;
  };

  // The pose a dragged one would join if it were let go here. Not one it was on when the drag
  // began (it was just detached from it) until it has been away, and never both ends of a path.
  const JOIN = 2.5;
  function joinTarget(d, q, e) {
    let best = null;
    for (const p of S.model.points) {
      if (p.name === d.name || isControl(p.name)) continue;
      const dist = Math.hypot(p.x - q.x, p.y - q.y);
      if (dist > JOIN) { d.on.delete(p.name); continue; }
      if (e.altKey || d.on.has(p.name) || S.model.paths.some((x) => x.pts.includes(d.name) && x.pts.includes(p.name))) continue;
      if (!best || dist < best.dist) best = { p, dist };
    }
    return best && best.p;
  }

  // While drawing, an existing pose under the pointer is used as it is.
  const poseUnder = (e) => {
    const el = e.target.closest('[data-point]');
    return el && !isControl(el.dataset.point) ? point(el.dataset.point) : null;
  };

  function bindField() {
    const svg = $('#field');

    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !S.model) return;
      const handle = e.target.closest('[data-handle]');
      const evEl = e.target.closest('[data-event]');
      const ptEl = e.target.closest('[data-point]');
      const pathEl = e.target.closest('[data-path]');

      if (S.mode === 'add' && !readonly()) {
        const q = snapPoint(clientToField(e), e);
        addSegment(poseUnder(e)?.name, q.x, q.y);
        return;
      }
      const htEl = e.target.closest('[data-htarget]');
      const hhEl = e.target.closest('[data-hhandle]');
      if ((htEl || hhEl) && !readonly() && S.selection?.type === 'path') {
        S.drag = { type: hhEl ? 'hturn' : 'hmove', index: Number((hhEl || htEl).dataset[hhEl ? 'hhandle' : 'htarget']), moved: false };
        svg.setPointerCapture(e.pointerId);
      } else if (evEl && routineEditable()) {
        // Held by where it was grabbed, so taking a pin by its head doesn't move its tip.
        const index = Number(evEl.dataset.event), part = evEl.dataset.part;
        const tip = posAt(geometry(pathNamed(S.selection.name)), stepForSelection().events[index][part]), q = clientToField(e);
        S.drag = { type: 'event', index, part, dx: tip.x - q.x, dy: tip.y - q.y, moved: false };
        svg.setPointerCapture(e.pointerId);
      } else if (handle && !readonly()) {
        S.drag = { type: 'heading', name: handle.dataset.handle, moved: false };
        svg.setPointerCapture(e.pointerId);
      } else if (ptEl) {
        S.selection = { type: 'point', name: ptEl.dataset.point };
        const p = point(ptEl.dataset.point);
        const on = new Set(S.model.points.filter((o) => Math.hypot(o.x - p.x, o.y - p.y) <= JOIN).map((o) => o.name));
        S.drag = readonly() ? null : { type: 'move', name: p.name, h: p.h, on, moved: false };
        if (S.drag) svg.setPointerCapture(e.pointerId);
        renderAll();
      } else if (pathEl) {
        S.selStep = null;
        S.selection = { type: 'path', name: pathEl.dataset.path };
        renderAll();
      } else {
        S.selection = null;
        renderAll();
      }
    });

    svg.addEventListener('pointermove', (e) => {
      if (!S.model) return;
      const raw = clientToField(e);
      S.cursor = raw;
      $('#readout').textContent = `x ${raw.x.toFixed(1)}   y ${raw.y.toFixed(1)}`;
      const d = S.drag;
      if (d) {
        if (!d.moved) { pushUndo(); d.moved = true; }
        if (d.type === 'hmove' || d.type === 'hturn') {
          const path = S.selection?.type === 'path' ? pathNamed(S.selection.name) : null;
          const t = path && path.headings && path.headings[d.index];
          const geo = t && geometry(path);
          if (geo) {
            if (d.type === 'hmove') {
              t.at = clamp(fractionNear(geo, raw), 0.01, 0.99);
            } else {
              const pos = posAt(geo, t.at);
              const a = deg(Math.atan2(raw.y - pos.y, raw.x - pos.x));
              t.deg = normDeg(e.shiftKey ? Math.round(a) : Math.round(a / 90) * 90);
            }
          }
          changed();
          return;
        }
        if (d.type === 'event') {
          const step = stepForSelection();
          const ev = step && step.events[d.index];
          const path = S.selection?.type === 'path' ? pathNamed(S.selection.name) : null;
          const geo = ev && path && geometry(path);
          if (geo) {
            const f = fractionNear(geo, { x: raw.x + d.dx, y: raw.y + d.dy });
            if (ev.type === 'marker') ev.at = f;
            else if (d.part === 'from') ev.from = Math.min(f, ev.to - 0.01);
            else ev.to = Math.max(f, ev.from + 0.01);
          }
          changed();
          return;
        }
        const p = point(d.name);
        if (d.type === 'move') {
          const to = isControl(d.name) ? null : joinTarget(d, raw, e);
          d.join = to && to.name;
          if (to) {
            S.guides = [];
            Object.assign(p, { x: to.x, y: to.y, h: to.h });
            changed();
            return;
          }
          const q = snapPoint(raw, e, d.name);
          Object.assign(p, { x: q.x, y: q.y, h: d.h });
        } else {
          const a = deg(Math.atan2(raw.y - p.y, raw.x - p.x));
          p.h = normDeg(e.shiftKey ? Math.round(a) : Math.round(a / 90) * 90);
        }
        fitPoint(p);
        changed();
      } else if (S.mode === 'add') {
        const p = poseUnder(e);
        if (p) S.guides = [];
        S.cursor = p ? { x: p.x, y: p.y, join: true } : snapPoint(raw, e);
        renderOverlay();
      }
    });

    svg.addEventListener('dblclick', (e) => {
      const pathEl = e.target.closest('[data-path]');
      if (pathEl && !readonly() && S.mode !== 'add') addControlAt(pathEl.dataset.path, clientToField(e));
    });

    const endDrag = (e) => {
      const d = S.drag;
      S.drag = null;
      if (d && d.join && e.type === 'pointerup') {
        swapPoint(S.model, d.name, d.join);
        S.selection = { type: 'point', name: d.join };
        S.guides = [];
        changed();
        flash('Joined. These paths now move together');
        return;
      }
      if (S.guides && S.guides.length) { S.guides = []; renderOverlay(); }
    };
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);
    svg.addEventListener('pointerleave', () => { $('#readout').textContent = ''; S.cursor = null; S.guides = []; if (S.mode === 'add') renderOverlay(); });

    svg.addEventListener('pointerover', (e) => {
      const el = e.target.closest('[data-point]');
      const name = el ? el.dataset.point : null;
      if (name === S.hover) return;
      S.hover = name;
      // A selected point's robot shows whatever is hovered; redrawing it would swallow a press on its dot.
      if (S.selection?.type !== 'point') renderOverlay();
    });
  }

  function setMode(mode) {
    S.mode = mode;
    $('#field').classList.toggle('adding', mode === 'add');
    renderAll();
  }

  // ---- routine ------------------------------------------------------------
  // The auto's steps in order: follow a path, run a named command, or wait. A path step can also carry markers (a command at a point along the path) and
  // speed zones (a speed cap between two points). Positions are fractions of the path's length.

  const routineOf = (m = S.model) => (m && m.routine) || null;
  const routineEditable = () => !!routineOf() && !routineOf().locked && !readonly();

  const option = (value, text, selected) => h('option', { value, selected, text });

  // The first entry only shows while nothing is chosen.
  const placeholder = (text, chosen) => !chosen && h('option', { value: '', selected: true, disabled: true, hidden: true, text });

  function commandSelect(c, onChange) {
    const all = S.config.commands;
    return h('select', { class: c.value ? '' : 'unset', 'aria-label': 'Command', disabled: !routineEditable(), onchange: (e) => onChange(cmdIn(e.target.value)) },
      placeholder(all.length ? 'Choose a command' : 'No commands in your code yet', c.value),
      c.value && !all.includes(c.value) && option(c.value, c.value, true),
      all.map((v) => option(v, v, v === c.value)));
  }

  function pathSelect(step, i) {
    const all = S.model.paths;
    return h('select', {
      class: step.path ? '' : 'unset', 'aria-label': 'Path to follow', disabled: !routineEditable(),
      onfocus: () => selectStep(i, true),
      onchange: (e) => {
        const name = e.target.value;
        S.selStep = i;
        S.selection = { type: 'path', name };
        editSteps((steps) => { steps[i].path = name; });
      },
    },
    placeholder(all.length ? 'Choose a path' : 'No paths drawn yet', step.path),
    all.map((p) => option(p.name, p.name, p.name === step.path)));
  }

  const secondsInput = (c, onCommit) => h('input', {
    type: 'number', min: 0, max: 600, step: 0.1, value: c.seconds == null ? '' : fmt(c.seconds), placeholder: '0', disabled: !routineEditable(), 'aria-label': 'Seconds to wait',
    onchange: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onCommit(clamp(v, 0, 600)); else renderAll(); },
  });

  function editSteps(fn) {
    if (!routineEditable()) return;
    edit((m) => fn(m.routine.steps));
  }

  function addStep(step) {
    editSteps((steps) => steps.push(step));
  }

  const NEW_STEPS = [
    ['Follow Path', () => ({ type: 'path', path: '', events: [] })],
    ['Named Command', () => cmdIn('')],
    ['Wait Command', () => ({ type: 'wait', seconds: null })],
  ];

  // Add an empty step from the + menu and go straight to the box that says what it does.
  function addBlank(make) {
    S.addMenu = false;
    addStep(make());
    const card = $('.steps').lastElementChild;
    card.scrollIntoView({ block: 'nearest' });
    card.querySelector('select, input').focus();
  }

  function toggleAddMenu(open) {
    S.addMenu = open;
    renderSidebar();
    if (open) $('.add-menu button').focus();
  }

  function addMenu() {
    const onkeydown = (e) => {
      if (!S.addMenu) return;
      const items = [...document.querySelectorAll('.add-menu button')];
      const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (e.key === 'Escape') { toggleAddMenu(false); $('.add > button').focus(); }
      else if (move) items[(items.indexOf(document.activeElement) + move + items.length) % items.length].focus();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    return h('div', { class: 'add', onkeydown },
      h('button', {
        type: 'button', class: 'icon', title: 'Add to the routine', 'aria-label': 'Add to the routine', 'aria-haspopup': 'menu', 'aria-expanded': String(S.addMenu),
        disabled: !routineEditable(), onclick: () => toggleAddMenu(!S.addMenu),
      }, icon('plus')),
      S.addMenu && h('div', { class: 'add-menu', role: 'menu' },
        NEW_STEPS.map(([text, make]) => h('button', { type: 'button', role: 'menuitem', onclick: () => addBlank(make), text }))));
  }

  // Move the step at index `from` so it ends up before index `to` (0..length) of the current list.
  function reorderStep(from, to) {
    editSteps((steps) => {
      const picked = steps[S.selStep];
      const [moved] = steps.splice(from, 1);
      steps.splice(to > from ? to - 1 : to, 0, moved);
      if (picked) S.selStep = steps.indexOf(picked);
    });
  }

  // Drag to reorder: the card lifts off the list and follows the pointer while the others slide
  // around an empty gap. The step order only changes when it is dropped.
  const drag = { suppressClick: false };

  function beginReorder(e, card, from) {
    if (e.button !== 0 || e.target.closest('select, input, button')) return;
    const list = card.parentNode;
    const startX = e.clientX, startY = e.clientY;
    let st = null; // set once the pointer has moved far enough to count as a drag

    const move = (ev) => {
      if (!st) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        st = lift(list, card, startY);
      }
      ev.preventDefault();
      carry(st, ev.clientY);
    };
    const end = (cancelled) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      if (st) drop(st, from, cancelled);
    };
    const up = () => end(false);
    const cancel = () => end(true);
    const key = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); end(true); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  }

  const cardsBefore = (list, gap, card) => [...list.children]
    .filter((r) => r !== card && r !== gap && gap.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_PRECEDING).length;

  function lift(list, card, startY) {
    const rect = card.getBoundingClientRect();
    const gap = h('li', { class: 'step-gap', 'aria-hidden': 'true' });
    gap.style.height = `${rect.height}px`;
    list.insertBefore(gap, card);
    Object.assign(card.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, zIndex: '50', pointerEvents: 'none' });
    card.classList.add('lifted');
    list.classList.add('reordering');
    document.body.style.cursor = 'grabbing';
    drag.suppressClick = true;
    return { list, card, gap, grab: startY - rect.top };
  }

  function carry(st, y) {
    const { list, card, gap } = st;
    const top = y - st.grab;
    card.style.top = `${top}px`;
    const side = $('#sidebar');
    const sr = side.getBoundingClientRect();
    if (y < sr.top + 28) side.scrollTop -= 10; else if (y > sr.bottom - 28) side.scrollTop += 10;

    const center = top + card.offsetHeight / 2;
    const others = [...list.children].filter((r) => r !== card && r !== gap);
    const want = others.filter((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2 < center; }).length;
    if (want === cardsBefore(list, gap, card)) return;

    const tops = new Map(others.map((r) => [r, r.getBoundingClientRect().top]));
    list.insertBefore(gap, others[want] || null);
    for (const r of others) {
      const dy = tops.get(r) - r.getBoundingClientRect().top;
      if (!dy) continue;
      r.style.transition = 'none';
      r.style.transform = `translateY(${dy}px)`;
      void r.offsetHeight;
      r.style.transition = 'transform 140ms ease';
      r.style.transform = '';
    }
  }

  function drop(st, from, cancelled) {
    const { list, card, gap } = st;
    const to = cardsBefore(list, gap, card);
    let done = false;
    const settle = () => {
      if (done) return;
      done = true;
      document.body.style.cursor = '';
      if (cancelled || to === from) renderSidebar();
      else reorderStep(from, to > from ? to + 1 : to);
      setTimeout(() => { drag.suppressClick = false; }, 0);
    };
    if (cancelled) { settle(); return; }
    card.style.transition = 'top 120ms ease';
    card.style.top = `${gap.getBoundingClientRect().top}px`;
    setTimeout(settle, 130);
  }

  function removeStep(i) {
    editSteps((steps) => {
      steps.splice(i, 1);
      S.selStep = null;
    });
  }

  function duplicateStep(i) {
    editSteps((steps) => {
      steps.splice(i + 1, 0, structuredClone(steps[i]));
      if (S.selStep > i) S.selStep++;
    });
  }

  // keepList leaves the list's elements alone, so a dropdown that is being opened stays open.
  function selectStep(i, keepList = false) {
    const step = routineOf().steps[i];
    if (step.type !== 'path' || !step.path || isSelected(step)) return;
    S.selStep = i;
    S.selection = { type: 'path', name: step.path };
    if (!keepList) { renderAll(); return; }
    [...$('.steps').children].forEach((card, k) => card.classList.toggle('sel', k === i));
    renderField();
    renderInspector();
    renderChrome();
  }

  const isSelected = (step) => step.type === 'path' && stepForSelection() === step;

  // The step whose markers and zones show for the selected path: the one picked in the
  // routine list, else the first step that follows it.
  function stepForSelection() {
    const r = routineOf();
    if (!r || S.selection?.type !== 'path') return null;
    const picked = r.steps[S.selStep];
    if (picked && picked.type === 'path' && picked.path === S.selection.name) return picked;
    return r.steps.find((st) => st.type === 'path' && st.path === S.selection.name) || null;
  }

  const ICONS = {
    plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
    grip: 'M4 9h16v2H4zM4 13h16v2H4z',
    duplicate: 'M9 3h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm0 2v10h10V5zM3 7h2v2H3zm0 4h2v2H3zm0 4h2v2H3zm0 4h2v2a2 2 0 0 1-2-2zm4 0h2v2H7zm4 0h2v2h-2zm4 0h2a2 2 0 0 1-2 2z',
    back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z',
    close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z',
    trash: 'M9 3h6l1 1h4v2H4V4h4zM6 7h12v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z',
    warning: 'M12 3 1.5 21h21zm0 4 7 12H5zm-1 4v4h2v-4zm0 5v2h2v-2z',
  };
  const icon = (name) => s('svg', { class: `i-${name}`, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: ICONS[name], 'fill-rule': 'evenodd' }));

  // Why a step can't run yet, if it can't.
  function stepProblem(step) {
    if (!isSet(step)) return { path: 'Choose a path', command: 'Choose a command', wait: 'Type how many seconds to wait' }[step.type] + '. Left out of the auto until then.';
    if (step.type === 'command') return notInCode(step.value) ? NOT_FOUND : null;
    const lost = [...new Set((step.events || []).filter((e) => e.type === 'marker').map((e) => e.command.value).filter(notInCode))];
    return lost.length ? `${NOT_FOUND}: ${lost.join(', ')}` : null;
  }

  // The auto won't build on the robot while it uses one of these.
  const NOT_FOUND = 'Not found in your code';
  const notInCode = (name) => !!name && !S.config.codeCommands.includes(name);
  const problemIcon = (text) => text && h('span', { class: 'problem', role: 'img', title: text, 'aria-label': text }, icon('warning'));

  function stepRow(step, i) {
    const ed = routineEditable();
    const problem = stepProblem(step);
    const count = (type) => (step.events || []).filter((e) => e.type === type).length;
    const marks = count('marker'), zones = count('zone');
    const meta = [marks && `${marks} event marker${marks > 1 ? 's' : ''}`, zones && `${zones} zone${zones > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
    const hits = step.type === 'path' && PL.hits.has(step.path);
    const body = step.type === 'path' ? [pathSelect(step, i), hits && h('span', { class: 'meta hits', text: hitText(step.path) }), meta && h('span', { class: 'meta', text: meta })]
      : step.type === 'command' ? commandSelect(step, (c) => editSteps((steps) => { steps[i] = c; }))
        : h('label', { class: 'secs' }, 'Wait', secondsInput(step, (v) => editSteps((steps) => { steps[i].seconds = v; })), 'seconds');
    const row = h('li', {
      class: `step ${step.type}${isSelected(step) ? ' sel' : ''}${ed ? ' movable' : ''}`,
      // Drag from anywhere on the card except its own controls.
      onpointerdown: ed ? (e) => beginReorder(e, row, i) : null,
      onclick: (e) => { if (!e.target.closest('select, input, button')) selectStep(i); },
    },
    icon('grip'),
    h('div', { class: 'step-body' }, body),
    problemIcon(problem),
    h('button', { type: 'button', class: 'icon', disabled: !ed, title: 'Duplicate', 'aria-label': 'Duplicate step', onclick: () => duplicateStep(i) }, icon('duplicate')),
    h('button', { type: 'button', class: 'icon', disabled: !ed, title: 'Remove', 'aria-label': 'Remove step', onclick: () => removeStep(i) }, icon('trash')));
    return row;
  }

  function stepList(cards) {
    const list = h('ol', { class: 'list steps' }, cards);
    // A drag ends with a click on whatever is under the pointer; that is not a click on a step.
    list.addEventListener('click', (e) => { if (drag.suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
    return list;
  }

  function routineSection() {
    const r = routineOf();
    if (!r) return null;
    return h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('span', { text: 'Routine' }), addMenu()),
      !S.config.commands.length && h('div', { class: 'note' }, 'No commands yet. Register them in your robot code and they show up here. ',
        h('button', { type: 'button', class: 'link', onclick: showSetupCode, text: 'How to set up' })),
      r.steps.length ? stepList(r.steps.map(stepRow)) : h('div', { class: 'empty', text: 'Nothing here yet. Add a step with +' }));
  }

  // A straight path is just its two ends. Split it up so a position part-way along (a marker, a
  // zone edge, the robot at some moment) can be found; curves are already sampled finely.
  function dense(pts, n = 200) {
    if (pts.length > 2) return pts;
    const [a, b] = pts;
    return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
  }

  // Path geometry for placing markers: sampled points with cumulative arc length.
  function geometry(p) {
    const raw = samples(S.model, p, 200);
    const pts = raw && dense(raw);
    if (!pts) return null;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    return { pts, cum, len: cum[cum.length - 1] };
  }

  function fractionNear(geo, q) {
    let best = 0, bestD = Infinity;
    geo.pts.forEach((a, i) => { const d = Math.hypot(a.x - q.x, a.y - q.y); if (d < bestD) { bestD = d; best = i; } });
    return geo.len ? Math.round((geo.cum[best] / geo.len) * 200) / 200 : 0;
  }

  // The part of the path between two fractions, for drawing a zone.
  function slice(geo, f0, f1) {
    const out = [];
    const at = (f) => posAt(geo, f);
    out.push(at(f0));
    geo.pts.forEach((a, i) => { if (geo.cum[i] > f0 * geo.len && geo.cum[i] < f1 * geo.len) out.push(a); });
    out.push(at(f1));
    return out;
  }

  // ---- the page with all autos ---------------------------------------------

  // A small picture of an auto: its paths on the field, and a dot where it starts.
  function thumbnail(auto) {
    const m = fromFile(auto), n = size();
    const start = m.paths.length ? point(m.paths[0].pts[0], m) : m.points[0];
    return s('svg', { class: 'thumb', viewBox: `0 0 ${n} ${n}`, 'aria-hidden': 'true' }, 
      m.paths.map((p) => s('polyline', { points: (samples(m, p) || []).map((q) => `${q.x},${flipY(q.y)}`).join(' ') })),
      start && s('circle', { cx: start.x, cy: flipY(start.y), r: 3 }));
  }

  function autoCard(auto) {
    const { name } = auto;
    return h('li', { class: 'auto' },
      h('button', { type: 'button', class: 'open', 'aria-label': `Open ${name}`, onclick: () => openCard(name).catch(fail) }, thumbnail(auto)),
      h('div', { class: 'auto-foot' }, autoName(name),
        h('button', { type: 'button', class: 'icon', disabled: auto.locked, title: 'Duplicate', 'aria-label': `Duplicate ${name}`, onclick: () => askName(name) }, icon('duplicate')),
        h('button', { type: 'button', class: 'icon', title: 'Delete', 'aria-label': `Delete ${name}`, onclick: () => deleteFile(name).catch(fail) }, icon('trash'))),
      auto.locked && h('div', { class: 'error-text', text: 'Can\'t be read' }));
  }

  // The name turns into a text box when clicked. Enter or clicking away keeps the change, Esc drops it.
  function autoName(name) {
    const rn = S.rename;
    if (!rn || rn.from !== name) {
      return h('button', { type: 'button', class: 'name', title: 'Click to rename', onclick: () => { S.rename = { from: name, name, error: '' }; renderAutos(); $('#rename').select(); }, text: name });
    }
    return h('div', { class: 'rename' },
      h('input', {
        id: 'rename', type: 'text', value: rn.name, autocomplete: 'off', spellcheck: 'false', 'aria-label': `New name for ${name}`,
        oninput: (e) => { rn.name = e.target.value; },
        onkeydown: (e) => { if (e.key === 'Enter') renaming = finishRename(rn); },
        onblur: () => { if (!drawingAutos) renaming = finishRename(rn); },
      }),
      rn.error && h('div', { class: 'error-text', role: 'alert', text: rn.error }));
  }

  let drawingAutos = false; // redrawing the page takes the box away, which is not the person leaving it
  let renaming = Promise.resolve(null); // the last rename: { from, to }, or null if nothing changed
  let released = Promise.resolve(); // done when no mouse button is held, so a redraw can't swallow a click

  async function finishRename(rn) {
    if (S.rename !== rn || rn.busy) return renaming;
    const to = rn.name.trim();
    rn.busy = true;
    let result = null;
    try {
      if (to && to !== rn.from) {
        await api(`/autos/${encodeURIComponent(rn.from)}`, { method: 'POST', body: { name: to } });
        result = { from: rn.from, to };
      }
      if (S.rename === rn) S.rename = null;
    } catch (err) {
      rn.error = err.message;
      rn.busy = false;
    }
    released.then(refreshFiles).then(renderAll).catch(fail);
    return result;
  }

  // Clicking a card right after typing its new name opens it under that name.
  async function openCard(name) {
    const done = await renaming;
    await openFile(done && done.from === name ? done.to : name);
  }

  function newCard() {
    const nf = S.newFile;
    if (!nf) return h('li', { class: 'auto new' }, h('button', { type: 'button', class: 'open', onclick: () => askName(null) }, icon('plus'), 'New auto'));
    return h('li', { class: 'auto new' }, h('form', { onsubmit: createFile },
      h('label', { for: 'new-name', text: nf.copyOf ? `Copy ${nf.copyOf} as` : 'Name the new auto' }),
      h('input', { id: 'new-name', type: 'text', value: nf.name, autocomplete: 'off', spellcheck: 'false', oninput: (e) => { nf.name = e.target.value; } }),
      nf.error && h('div', { class: 'error-text', role: 'alert', text: nf.error }),
      h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary', text: 'Create' }),
        h('button', { type: 'button', onclick: cancelName, text: 'Cancel' }))));
  }

  function renderAutos() {
    drawingAutos = true;
    setChildren($('#autos'), h('h1', { text: 'Autos' }), h('ul', {}, newCard(), S.files.map(autoCard)));
    drawingAutos = false;
    // Keeps the cursor in the name when something else redraws the page.
    const input = $('#rename') || $('#new-name');
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  function askName(copyOf) {
    S.rename = null;
    S.newFile = { copyOf, name: '', error: '' };
    renderAutos();
  }

  function cancelName() {
    S.newFile = null;
    renderAutos();
  }

  async function createFile(e) {
    e.preventDefault();
    const nf = S.newFile;
    try {
      const { name } = await api('/autos', { method: 'POST', body: { name: nf.name.trim(), copyOf: nf.copyOf || undefined } });
      S.newFile = null;
      await openFile(name);
    } catch (err) {
      nf.error = err.message;
      renderAll();
    }
  }

  async function deleteFile(name) {
    if (!await ask(`Delete ${name}?`, 'This deletes the auto for good. You can\'t undo it.', 'Delete auto')) return;
    await api(`/autos/${encodeURIComponent(name)}`, { method: 'DELETE' });
    await refreshFiles();
    renderAll();
    flash(`Deleted ${name}`);
  }

  // Back to the page with all autos.
  async function closeFile() {
    await save();
    if (S.offline) { flash('Not saved yet', true); return; }
    S.file = null;
    S.model = null;
    S.selection = null;
    S.mode = 'select';
    PL.playing = false;
    await refreshFiles();
    renderAll();
  }

  // ---- sidebar ------------------------------------------------------------

  const renderSidebar = () => setChildren($('#sidebar'), routineSection());

  // ---- inspector ----------------------------------------------------------

  const row = (label, control, cls = '') => h('div', { class: `row ${cls}` }, h('label', { text: label }), control);

  function numberInput(value, onCommit, step = 0.1) {
    return h('input', {
      type: 'number', step, value: fmt(value), disabled: readonly(),
      onchange: (e) => {
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v)) onCommit(v); else renderInspector();
      },
    });
  }

  function nameInput(current, taken, onCommit) {
    const err = h('div', { class: 'error-text' });
    const input = h('input', {
      type: 'text', value: current, spellcheck: 'false', autocomplete: 'off', disabled: readonly(),
      onchange: (e) => {
        const v = e.target.value.trim();
        if (v === current) { err.textContent = ''; input.classList.remove('invalid'); return; }
        let problem = '';
        if (!NAME.test(v)) problem = 'Letters, digits, spaces and _ only; must start with a letter.';
        else if (taken(v)) problem = `"${v}" is already used.`;
        if (problem) { err.textContent = problem; input.classList.add('invalid'); return; }
        onCommit(v);
      },
    });
    return h('div', {}, input, err);
  }

  function seg(options, current, onPick) {
    return h('div', { class: 'seg' }, options.map(([value, label]) =>
      h('button', { type: 'button', class: value === current ? 'active' : '', disabled: readonly(), onclick: () => onPick(value), text: label })));
  }

  const addButton = (label, disabled, onclick, title = label) => h('button', { type: 'button', class: 'icon', disabled, title, 'aria-label': label, onclick }, icon('plus'));

  const removeButton = (label, disabled, onclick) => h('button', { type: 'button', class: 'icon remove', disabled, title: label, 'aria-label': label, onclick }, icon('close'));

  // What is selected, and a button that deletes it if it can be.
  const inspectorHead = (name, trash) => h('div', { class: 'title' }, name,
    trash && h('button', { type: 'button', class: 'icon', disabled: trash.disabled, title: trash.title, 'aria-label': trash.title, onclick: trash.onclick }, icon('trash')));

  const labelled = (text, control) => h('label', { class: 'labelled' }, h('span', { text }), control);
  const between = (a, b) => h('div', { class: 'between' }, a, h('span', { class: 'arrow', 'aria-hidden': 'true', text: '→' }), b);
  const xy = (p) => [numberInput(p.x, (v) => edit(() => { p.x = round1(v); fitPoint(p); })), numberInput(p.y, (v) => edit(() => { p.y = round1(v); fitPoint(p); }))];

  const headingInput = (p) => numberInput(p.h, (v) => edit(() => { p.h = normDeg(Math.round(v * 10) / 10); fitPoint(p); }), 1);

  // The heading at one end of a path belongs to the pose there. A file can take it from another
  // point; typing a heading puts it back on the path's own end.
  const endHeading = (p, key, own) => numberInput(point(p.heading[key]).h, (v) => edit(() => {
    p.heading[key] = own;
    const q = point(own);
    q.h = normDeg(Math.round(v * 10) / 10);
    fitPoint(q);
  }), 1);

  function renderInspector() {
    const root = $('#inspector');
    const m = S.model;
    const sel = S.selection;
    $('#details').hidden = !m || !sel;
    if (!m || !sel) { setChildren(root); return; }

    if (sel.type === 'point') {
      const p = point(sel.name);
      if (!p) return setChildren(root);
      const ctrl = isControl(p.name);
      const [x, y] = xy(p);
      const pathLink = (path) => h('button', { type: 'button', class: 'link', onclick: () => { S.selection = { type: 'path', name: path.name }; renderAll(); }, text: path.name });
      const list = ctrl ? [] : visits(p.name);
      const free = !roles(p.name).length;
      setChildren(root,
        inspectorHead(h('div', { class: 'what', text: ctrl ? 'Control point' : list.length > 1 ? 'Shared position' : 'Position' }),
          (ctrl || free) && { disabled: readonly(), title: ctrl ? 'Delete control point' : 'Delete position', onclick: () => deletePoint(p.name) }),
        h('div', { class: 'numbers' }, labelled('X', x), labelled('Y', y), !ctrl && labelled('Heading', headingInput(p))),
        ctrl && h('div', { class: 'use' }, h('span', {}, 'On ', roles(p.name).map((r, i) => [i ? ', ' : '', pathLink(r.path)]))),
        list.map((ends) => h('div', { class: 'use' },
          h('span', {}, ends.length === 1 ? [ends[0].end === 'start' ? 'Start of ' : 'End of ', pathLink(ends[0].path)]
            : [...ends].sort((a, b) => (a.end === 'end' ? 0 : 1) - (b.end === 'end' ? 0 : 1)).map((x2, i) => [i ? ' → ' : '', pathLink(x2.path)])),
          list.length > 1 && h('button', { type: 'button', class: 'small', disabled: readonly(), title: 'Give it a position of its own, so it can move separately', onclick: () => detach(p.name, ends), text: 'Detach' }))));
      return;
    }

    const p = pathNamed(sel.name);
    if (!p) return setChildren(root);
    const first = p.pts[0], last = p.pts[p.pts.length - 1];
    const hd = p.heading || { mode: 'default' };
    const controls = p.pts.slice(1, -1);

    setChildren(root,
      inspectorHead(nameInput(p.name, (v) => m.paths.some((x) => x.name === v), (v) => renamePath(p.name, v)),
        { disabled: readonly(), title: 'Delete path', onclick: () => deletePath(p.name) }),
      hd.mode === 'linear'
        ? between(labelled('Start heading', endHeading(p, 'from', first)), labelled('End heading', endHeading(p, 'to', last)))
        : row('Heading', h('button', { type: 'button', class: 'small', disabled: readonly(), onclick: () => makeHeadingLinear(p.name), text: 'Change to linear' })),
      h('hr', { class: 'rule' }),
      h('div', { class: 'section-head' }, h('span', { text: 'Control points' }), addButton('Add control point', readonly(), addControlToSelected)),
      controls.map((n, i) => {
        const label = `Control point ${i + 1}`;
        const [x, y] = xy(point(n));
        x.setAttribute('aria-label', `${label} x`);
        y.setAttribute('aria-label', `${label} y`);
        return h('div', { class: 'event' },
          h('div', { class: 'event-head' },
            h('button', { type: 'button', class: 'link', onclick: () => { S.selection = { type: 'point', name: n }; renderAll(); }, text: label }),
            removeButton(`Remove ${label.toLowerCase()}`, readonly(), () => deletePoint(n))),
          h('div', { class: 'event-head' }, h('span', { class: 'muted', text: 'X' }), x, h('span', { class: 'muted', text: 'Y' }), y));
      }),
      hd.mode !== 'default' && headingTargetsSection(p),
      eventsSection(p));
  }

  // Heading targets: the robot is facing `deg` by `at` of the way along the path, then heads on
  // toward the next target (or the path's own end heading). Saved in the paths class.
  function headingTargetsSection(p) {
    const list = p.headings || [];
    const set = (fn) => edit(() => { if (!p.headings) p.headings = []; fn(p.headings); if (!p.headings.length) delete p.headings; });
    const add = () => {
      const geo = geometry(p);
      const guess = geo ? Math.round(deg(headingAt({ ...geo, path: p, entering: 0 }, 0.5))) : 0;
      set((hs) => hs.push({ at: 0.5, deg: normDeg(Math.round(guess / 90) * 90) }));
    };
    return [
      h('div', { class: 'section-head' }, h('span', { text: 'Heading targets' }),
        addButton('Add heading target', readonly(), add)),
      list.map((t) => h('div', { class: 'event' },
        h('div', { class: 'event-head' },
          h('span', { class: 'muted', text: 'At' }),
          h('input', {
            type: 'number', min: 1, max: 99, step: 1, value: String(Math.round(t.at * 1000) / 10), disabled: readonly(), 'aria-label': 'Position, percent',
            onchange: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(() => { t.at = clamp(v, 1, 99) / 100; }); else renderAll(); },
          }),
          h('span', { class: 'muted', text: '%' }),
          removeButton('Remove heading target', readonly(), () => set((hs) => hs.splice(hs.indexOf(t), 1)))),
        h('div', { class: 'event-head' },
          h('span', { class: 'muted', text: 'Face' }),
          h('input', {
            type: 'number', step: 1, value: String(Math.round(t.deg * 10) / 10), disabled: readonly(), 'aria-label': 'Heading, degrees',
            onchange: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(() => { t.deg = normDeg(Math.round(v * 10) / 10); }); else renderAll(); },
          }),
          h('span', { class: 'muted', text: '°' })))),
    ];
  }

  const pctInput = (fraction, onCommit, label) => h('input', {
    type: 'number', min: 0, max: 100, step: 1, value: String(Math.round(fraction * 1000) / 10), disabled: !routineEditable(), 'aria-label': label,
    onchange: (e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onCommit(clamp(v, 0, 100) / 100); else renderAll(); },
  });

  // Markers and speed zones of the routine step that follows the selected path.
  function eventsSection(p) {
    const r = routineOf();
    if (!r) return [];
    const step = stepForSelection();
    if (!step) {
      return [h('hr', { class: 'rule' }),
        h('div', { class: 'muted', text: 'This path is not in the routine.' }),
        h('div', { class: 'actions' }, h('button', { type: 'button', disabled: !routineEditable(), onclick: () => addStep({ type: 'path', path: p.name, events: [] }), text: 'Add to routine' }))];
    }
    const ed = routineEditable();
    const remove = (e) => removeButton('Remove', !ed, () => editSteps(() => { step.events.splice(step.events.indexOf(e), 1); }));
    const markers = step.events.filter((e) => e.type === 'marker');
    const zones = step.events.filter((e) => e.type === 'zone');

    return [
      h('div', { class: 'section-head' }, h('span', { text: 'Event markers' }),
        addButton('Add event marker', !ed || !S.config.commands.length, () => editSteps(() => { step.events.push({ type: 'marker', at: 0.5, command: cmdIn(S.config.commands[0]) }); }),
          S.config.commands.length ? 'Add event marker' : 'Register a command in your robot code first')),
      markers.map((e) => h('div', { class: 'event' },
        h('div', { class: 'event-head' }, h('span', { class: 'muted', text: 'At' }), pctInput(e.at, (v) => editSteps(() => { e.at = v; }), 'Position, percent'), h('span', { class: 'muted', text: '%' }), remove(e)),
        h('div', { class: 'event-head' }, commandSelect(e.command, (c) => editSteps(() => { e.command = c; })), problemIcon(notInCode(e.command.value) && NOT_FOUND)))),
      h('div', { class: 'section-head spaced' }, h('span', { text: 'Speed zones' }),
        addButton('Add speed zone', !ed, () => editSteps(() => { step.events.push({ type: 'zone', from: 0.3, to: 0.6, speed: 0.5 }); }))),
      zones.map((e) => h('div', { class: 'event' },
        h('div', { class: 'event-head' },
          h('span', { class: 'muted', text: 'From' }), pctInput(e.from, (v) => editSteps(() => { e.from = Math.min(v, e.to - 0.01); }), 'Zone start, percent'),
          h('span', { class: 'muted', text: 'to' }), pctInput(e.to, (v) => editSteps(() => { e.to = Math.max(v, e.from + 0.01); }), 'Zone end, percent'),
          h('span', { class: 'muted', text: '%' }), remove(e)),
        h('div', { class: 'event-head' }, h('span', { class: 'muted', text: 'Max' }),
          h('input', {
            type: 'number', min: 1, max: 100, step: 1, value: String(Math.round(e.speed * 100)), disabled: !ed, 'aria-label': 'Max speed, percent of full speed',
            onchange: (ev) => { const v = parseFloat(ev.target.value); if (v > 0) editSteps(() => { e.speed = clamp(v, 1, 100) / 100; }); else renderAll(); },
          }), h('span', { class: 'muted', text: '% speed' })))),
    ];
  }

  // ---- banner / chrome ----------------------------------------------------

  function renderChrome() {
    const banner = $('#banner');
    const m = S.model;
    banner.hidden = !S.offline && !S.config.problem && !(m && m.locked);
    if (S.offline) {
      setChildren(banner, h('strong', { text: 'Lost the connection to the app. ' }),
        'Your edits stay on this page and save as soon as it is back.');
    } else if (S.config.problem) {
      setChildren(banner, h('strong', { text: 'Using default settings. ' }), S.config.problem);
    } else if (m && m.locked) {
      setChildren(banner, h('strong', { text: `${S.file} can't be read, so it won't be changed. ` }), m.issues[0]);
    }
    $('#hint').textContent = S.mode === 'add'
      ? 'Click to place the next point · click an existing point to reuse it · Esc to finish'
      : m && !m.locked && !m.paths.length ? 'Press P, then click on the field to draw a path' : '';
    $('#back').hidden = $('#auto-name').hidden = !S.file;
    $('#logo').hidden = $('#app-name').hidden = $('#project').hidden = !!S.file;
    $('#auto-name').textContent = S.file || '';
  }

  function renderAll() {
    buildTimeline(); // first, because the rest shows where the robot would hit something
    $('#autos').hidden = !!S.file;
    $('main').hidden = !S.file;
    if (!S.file) { renderAutos(); renderChrome(); renderRobot(); renderPlayerChrome(); return; }
    renderSidebar();
    renderField();
    renderInspector();
    renderChrome();
    renderRobot();
    renderPlayerChrome();
  }

  // ---- files / live updates -----------------------------------------------

  const fail = (err) => flash(err.message, true);

  async function refreshFiles() {
    S.files = await api('/autos');
    if (S.file && !S.files.some((f) => f.name === S.file)) { S.file = null; S.model = null; }
  }

  async function openFile(name) {
    await save();
    S.model = fromFile(await api(`/autos/${encodeURIComponent(name)}`));
    S.file = name;
    S.rename = null;
    S.selection = null;
    S.selStep = null;
    S.undo = [];
    S.redo = [];
    S.mode = 'select';
    $('#field').classList.remove('adding');
    setStatus('');
    PL.time = 0;
    PL.playing = false;
    renderAll();
  }

  async function onDiskChange(names) {
    await refreshFiles();
    if (S.file && names.includes(S.file) && !S.saving) {
      const keep = S.selection;
      S.model = fromFile(await api(`/autos/${encodeURIComponent(S.file)}`));
      S.selection = keep && (keep.type === 'path' ? pathNamed(keep.name) : point(keep.name)) ? keep : null;
      S.undo = [];
      S.redo = [];
      flash('Updated from disk');
    }
    renderAll();
  }

  function connectEvents() {
    const es = new EventSource('/api/events');
    es.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (!S.config) return;
      if (msg.type === 'autos') onDiskChange(msg.names).catch(fail);
      if (msg.type === 'config') api('/config').then(applyConfig).catch(fail);
    };
    es.onerror = () => { if (S.config) setOffline(true); };
    es.onopen = () => {
      if (!S.offline) return;
      setOffline(false);
      if (S.saving) save();
      else onDiskChange(S.file ? [S.file] : []).catch(fail);
    };
  }

  // ---- project and settings -------------------------------------------------

  function applyConfig(config) {
    const before = S.config;
    S.config = config;
    const { robot } = config.settings;
    S.robot = { w: robot.width, l: robot.length };
    $('#project').textContent = config.project.name;
    $('#project').title = `${config.project.root}\nClick to open another project`;
    document.title = `${config.project.name} - Path Visualizer`;
    if (!before || before.settings.fieldSize !== config.settings.fieldSize) buildField();
    renderAll();
    if ($('#settings').open) renderLibrary();
  }

  async function saveSettings(change) {
    applyConfig(await api('/settings', { method: 'PUT', body: { ...S.config.settings, ...change } }));
  }

  async function openProject(folder) {
    await save();
    const config = await api('/project', { method: 'POST', body: { folder } });
    S.file = null;
    S.model = null;
    S.selection = null;
    S.files = [];
    S.newFile = null;
    S.rename = null;
    S.config = null;
    $('#settings').close();
    applyConfig(config);
    $('#welcome').close();
    await startProject();
  }

  async function startProject() {
    await refreshFiles();
    renderAll();
  }

  // The system's folder window. null if it was closed without picking one.
  async function pickFolder() {
    return window.pathvizDesktop ? window.pathvizDesktop.pickFolder() : (await api('/folder', { method: 'POST' })).folder;
  }

  async function showWelcome(problem = '') {
    const { recent } = await api('/project');
    const dialog = $('#welcome');
    const error = h('div', { class: 'error-text', role: 'alert', text: problem });
    const go = (folder) => openProject(folder).catch((e) => { error.textContent = e.message; });
    const others = recent.filter((r) => !S.config || r !== S.config.project.root);
    setChildren(dialog,
      h('h2', { text: 'Open a robot project' }),
      h('p', { class: 'muted', text: 'Pick your FTC project folder, the one with TeamCode in it.' }),
      h('button', { type: 'button', class: 'primary', onclick: () => pickFolder().then((f) => f && go(f)).catch((e) => { error.textContent = e.message; }), text: 'Choose folder…' }),
      error,
      others.length > 0 && [h('div', { class: 'section-head spaced' }, h('span', { text: 'Recent' })),
        h('ul', { class: 'recent' }, others.map((r) => h('li', {}, h('button', { type: 'button', onclick: () => go(r) },
          h('strong', { text: r.split(/[\\/]/).pop() }), h('span', { class: 'muted', text: r })))))],
      S.config && h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => dialog.close(), text: 'Cancel' })));
    if (!dialog.open) dialog.showModal();
  }

  const SETUP_CODE = `// When your robot is set up for an auto. red is true on the red alliance.
PathVisualizer.configure(
        () -> follower,
        pose -> follower.setPose(pose), // or your own method
        path -> PedroCommands.follow(follower, path),
        () -> red);
PathVisualizer.registerNamedCommand("Intake", intake.run());

// In your opmode, on init. This also sets the robot's start pose:
Command auto = PathVisualizer.buildAuto("Two Tip");

// On start:
auto.schedule();

// In your loop, unless you use NextFTC:
follower.update();
Scheduler.execute();`;

  function showSetupCode() {
    const dialog = $('#setup');
    setChildren(dialog, h('h2', { text: 'Run an auto from your code' }), h('pre', { text: SETUP_CODE }),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onclick: () => dialog.close(), text: 'Done' })));
    dialog.showModal();
  }

  // The button is there while the project still needs something.
  function renderLibrary(installed = false) {
    const { library: lib } = S.config;
    const note = (text, error) => h('p', { class: error ? 'error-text' : 'muted', role: 'status', text });
    const install = async () => {
      try { applyConfig(await api('/library', { method: 'POST' })); renderLibrary(true); } catch (e) { $('#library-note').replaceChildren(note(e.message, true)); }
    };
    const needed = !lib.current || lib.missing.length > 0;
    setChildren($('#library'), needed && !lib.outdated.length ? h('button', { type: 'button', class: 'primary', onclick: install, text: 'Install dependencies' })
      : h('span', { class: 'muted', text: lib.outdated.length ? 'Needs an update' : 'Installed' }));
    setChildren($('#library-note'), lib.outdated.length ? note(`${lib.outdated.join(' and ')} in this project is too old. Update to Pedro Pathing 3 and NextFTC v2.`, true)
      : installed && note('Now click Sync Now in Android Studio.'));
  }

  const SHORTCUTS = [['P', 'Draw new paths'], ['Esc', 'Stop drawing / deselect'], ['Click', 'Select a path or point'], ['Drag', 'Move a point; onto another to join them'], ['Alt', 'Drag without snapping'],
    ['Shift', 'Whole inches · free heading'], ['Double-click', 'Add a control point to a path'], ['Space', 'Play the auto'], ['Arrows', 'Nudge the selected point'],
    ['Delete', 'Remove what is selected'], [/^Mac/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z', 'Undo (Shift: redo)']];

  function openSettings() {
    const dialog = $('#settings');
    const { settings: st, codeMotion, project } = S.config;
    const field = (label, control) => h('label', { class: 'field' }, h('span', { text: label }), control);
    const number = (name, value, placeholder) => h('input', { name, type: 'number', step: 'any', min: 0, value: value ?? '', placeholder: placeholder ?? '' });
    const choice = (name, value, options) => h('select', { name }, options.map(([v, text]) => h('option', { value: v, selected: v === value, text })));
    const error = h('div', { class: 'error-text', role: 'alert' });
    const motion = [['maxVelocity', 'Top speed (in/s)'], ['naturalDecel', 'Coasting deceleration (in/s²)'], ['brakeLinear', 'Linear brake coefficient'],
      ['brakeQuadratic', 'Quadratic brake coefficient'], ['accelTimeConstant', 'Time to 63% of top speed (s)']];

    const submit = async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      const val = (n) => parseFloat(f[n].value);
      const set = {};
      for (const [k] of motion) if (f[k].value !== '') set[k] = val(k);
      try {
        await save(); // the server redraws the autos when the alliance changes
        await saveSettings({
          drawnAlliance: f.drawnAlliance.value, fieldSize: val('fieldSize'), eventLeadSeconds: val('eventLeadSeconds'),
          robot: { width: val('robotWidth'), length: val('robotLength') },
          motion: set,
          collisions: { ...S.config.settings.collisions, on: f.collisions.checked },
        });
        dialog.close();
      } catch (err) { error.textContent = err.message; }
    };

    setChildren(dialog,
      h('h2', { text: 'Project settings' }),
      h('form', { onsubmit: submit },
        h('h3', { text: 'Project' }),
        h('div', { class: 'field' }, h('span', { text: 'Project folder' }),
          h('div', { class: 'project-row' }, h('span', { class: 'folder', title: project.root, text: project.name }),
            h('button', { type: 'button', onclick: changeProject, text: 'Change project' }))),
        h('div', { class: 'field' }, h('span', { text: 'Dependencies' }), h('div', { id: 'library' })),
        h('div', { id: 'library-note' }),
        h('h3', { text: 'Alliance' }),
        field('Autos are drawn for', choice('drawnAlliance', st.drawnAlliance, [['red', 'Red'], ['blue', 'Blue']])),
        h('h3', { text: 'Field and robot' }),
        field('Robot width (in)', number('robotWidth', st.robot.width)),
        field('Robot length (in)', number('robotLength', st.robot.length)),
        field('Field size (in)', number('fieldSize', st.fieldSize)),
        field('Fire event markers early by (s)', number('eventLeadSeconds', st.eventLeadSeconds)),
        h('div', { class: 'field' }, h('label', { for: 'collisions-on', text: 'Warn about collisions' }),
          h('div', { class: 'collisions-row' }, h('input', { id: 'collisions-on', name: 'collisions', type: 'checkbox', checked: st.collisions.on }),
            h('button', { type: 'button', onclick: openCollisions, text: 'Edit collisions' }))),
        h('h3', { text: 'Playback speed' }),
        motion.map(([k, label]) => field(label, number(k, st.motion[k], Number(codeMotion[k].toPrecision(3))))),
        h('h3', { text: 'Keyboard and mouse' }),
        h('dl', { class: 'keys' }, SHORTCUTS.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
        h('div', { class: 'actions sticky' }, error, h('span', { class: 'unsaved', role: 'alert' }),
          h('button', { type: 'submit', class: 'primary', text: 'Save' }), h('button', { type: 'button', class: 'cancel', onclick: () => dialog.close(), text: 'Cancel' }))));
    renderLibrary();
    settingsAsOpened = settingsValues();
    dialog.showModal();
  }

  let settingsAsOpened = '';
  const settingsValues = () => JSON.stringify([...new FormData($('#settings form'))]);

  // Another project has its own settings, so changes to these have to be saved or dropped first.
  async function changeProject() {
    if (settingsValues() !== settingsAsOpened) { leaveSettings(); return; }
    try {
      const folder = await pickFolder();
      if (folder) await openProject(folder);
    } catch (e) { await showWelcome(e.message); }
  }

  // Clicking outside or pressing Esc closes the settings, unless that would lose changes.
  function leaveSettings() {
    if (settingsValues() === settingsAsOpened) { $('#settings').close(); return; }
    $('#settings .unsaved').textContent = 'You have unsaved changes.';
    $('#settings .cancel').textContent = 'Discard';
  }

  // ---- playback -----------------------------------------------------------
  // Follows Pedro: a path is a Bezier curve through [start, ...controls, end]; heading is
  // interpolated against arc-length completion. Linear takes the shortest turn, tangent
  // follows the curve, and a path with no heading call leaves the robot's heading alone.

  const TAU = Math.PI * 2;
  const norm = (a) => ((a % TAU) + TAU) % TAU;
  const normSigned = (a) => { const n = norm(a); return n >= Math.PI ? n - TAU : n; };
  const PL = { seq: 'steps', timeline: null, hits: new Map(), time: 0, playing: false, rate: 1, last: 0 };

  // Commands take no time in the preview, so only paths and waits count.
  const currentSteps = () => (PL.seq === 'steps' ? routineOf().steps.filter((st) => isSet(st) && st.type !== 'command')
    .map((st) => (st.type === 'path' ? { type: 'path', name: st.path, events: st.events } : st)) : S.model.paths.map((p) => ({ type: 'path', name: p.name })));

  function posAt(seg, f) {
    const target = f * seg.len;
    const { cum, pts } = seg;
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= target) lo = mid; else hi = mid;
    }
    const u = clamp((target - cum[lo]) / (cum[hi] - cum[lo] || 1), 0, 1);
    return { x: pts[lo].x + (pts[hi].x - pts[lo].x) * u, y: pts[lo].y + (pts[hi].y - pts[lo].y) * u, i: lo };
  }

  // The heading along a path: its own mode's heading at the start and end, and between them the
  // heading targets (each reached at its position, turning the shorter way, then on to the next).
  function headingAt(seg, f) {
    const targets = seg.path.headings;
    if (!targets || !targets.length || (seg.path.heading || {}).mode === 'default') return baseHeadingAt(seg, f);
    const stops = [{ at: 0, h: baseHeadingAt(seg, 0) },
      ...[...targets].sort((a, b) => a.at - b.at).map((t) => ({ at: t.at, h: norm(rad(t.deg)) })),
      { at: 1, h: baseHeadingAt(seg, 1) }];
    let i = 0;
    while (i < stops.length - 2 && f > stops[i + 1].at) i++;
    const span = stops[i + 1].at - stops[i].at;
    const u = span > 0 ? clamp((f - stops[i].at) / span, 0, 1) : 1;
    return norm(stops[i].h + normSigned(stops[i + 1].h - stops[i].h) * u);
  }

  function baseHeadingAt(seg, f) {
    const hd = seg.path.heading || { mode: 'default' };
    const pos = posAt(seg, f);
    const tangent = () => {
      const a = seg.pts[Math.max(0, pos.i - 1)], b = seg.pts[Math.min(seg.pts.length - 1, pos.i + 2)];
      return Math.atan2(b.y - a.y, b.x - a.x);
    };
    switch (hd.mode) {
      case 'linear': {
        const a = norm(rad(point(hd.from).h));
        return norm(a + normSigned(norm(rad(point(hd.to).h)) - a) * f);
      }
      case 'constant': return rad(point(hd.point).h);
      case 'tangent': return tangent();
      case 'reverseTangent': return tangent() + Math.PI;
      case 'facing': { const q = point(hd.point); return Math.atan2(q.y - pos.y, q.x - pos.x); }
      default: return seg.entering;
    }
  }

  // The fraction of a segment covered after `time` seconds on it.
  function fractionAt(seg, time) {
    const target = clamp(time / seg.scale, 0, seg.tc[seg.tc.length - 1]);
    const { cum, tc } = seg;
    let lo = 0, hi = tc.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (tc[mid] <= target) lo = mid; else hi = mid;
    }
    const u = clamp((target - tc[lo]) / (tc[hi] - tc[lo] || 1), 0, 1);
    return seg.len ? clamp((cum[lo] + (cum[hi] - cum[lo]) * u) / seg.len, 0, 1) : 1;
  }

  // How fast the robot goes at each sample along a path, from the robot's own numbers
  // (its Pedro constants, or the settings): it speeds up like a motor (fast at first, easing into top speed), takes zone
  // caps as a fraction of top speed, sheds speed at its natural deceleration (so it has to start
  // slowing before a zone does), and stops at the end of the path in the distance its brake
  // controller needs (c1*v + c2*v^2). Each path starts and ends at rest.
  function speedProfile(cum, zones) {
    const R = S.config.motion;
    const n = cum.length, len = cum[n - 1];
    const cap = cum.map((d) => R.maxVelocity * Math.min(1, ...zones.filter((z) => d / len >= z.from && d / len < z.to).map((z) => z.speed)));
    const stopSpeed = (room) => (R.brakeQuadratic > 0
      ? (-R.brakeLinear + Math.sqrt(R.brakeLinear ** 2 + 4 * R.brakeQuadratic * room)) / (2 * R.brakeQuadratic)
      : room / (R.brakeLinear || 1));

    const limit = cap.slice();
    limit[n - 1] = 0;
    for (let i = n - 2; i >= 0; i--) {
      const ds = cum[i + 1] - cum[i];
      limit[i] = Math.min(limit[i], Math.sqrt(limit[i + 1] ** 2 + 2 * R.naturalDecel * ds), stopSpeed(len - cum[i]));
    }

    const v = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) {
      const ds = cum[i + 1] - cum[i];
      const accel = Math.max(0, (R.maxVelocity - v[i]) / R.accelTimeConstant);
      v[i + 1] = Math.min(limit[i + 1], Math.sqrt(v[i] ** 2 + 2 * accel * ds));
    }

    const tc = [0];
    for (let i = 1; i < n; i++) tc.push(tc[i - 1] + (2 * (cum[i] - cum[i - 1])) / Math.max(v[i - 1] + v[i], 1e-6));
    return { v, tc };
  }

  function buildTimeline() {
    const m = S.model;
    if (!m) { PL.timeline = null; PL.hits = new Map(); return; }
    const segs = [];
    let t = 0, heading = null;
    for (const step of currentSteps()) {
      if (step.type === 'wait') { t += step.seconds; continue; }
      const p = pathNamed(step.name);
      const raw = p && samples(m, p, 200);
      const pts = raw && dense(raw);
      if (!pts) continue;
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      const len = cum[cum.length - 1];
      const zones = (step.events || []).filter((e) => e.type === 'zone');
      const { v, tc } = speedProfile(cum, zones);
      const dur = Math.max(tc[tc.length - 1], 0.2);
      const seg = { path: p, t0: t, dur, pts, cum, tc, v, len, zones, scale: dur / (tc[tc.length - 1] || 1), entering: heading ?? rad(point(p.pts[0]).h) };
      heading = headingAt(seg, 1);
      segs.push(seg);
      t += dur;
    }
    PL.timeline = { segs, total: t };
    PL.time = Math.min(PL.time, t);
    findHits();
  }

  // ---- collisions -----------------------------------------------------------

  const collisionBoxes = () => S.config.settings.collisions.boxes || S.config.defaultCollisions;

  // The walls are boxes too, just outside the field. edge is the strip that turns red.
  function obstacles() {
    const n = size(), far = 100, long = n + 2 * far, thin = 1.5;
    return [...collisionBoxes(),
      { wall: true, x: -far, y: -far, width: far, height: long, edge: { x: -thin, y: 0, width: thin, height: n } },
      { wall: true, x: n, y: -far, width: far, height: long, edge: { x: n, y: 0, width: thin, height: n } },
      { wall: true, x: -far, y: -far, width: long, height: far, edge: { x: 0, y: -thin, width: n, height: thin } },
      { wall: true, x: -far, y: n, width: long, height: far, edge: { x: 0, y: n, width: n, height: thin } }];
  }

  // Whether the robot at a pose overlaps a box. Only touching it doesn't count.
  function overlaps(pose, b) {
    const { w, l } = S.robot;
    const cos = Math.cos(pose.h), sin = Math.sin(pose.h), c = Math.abs(cos), n = Math.abs(sin);
    const bw = b.width / 2, bh = b.height / 2, touch = 0.05;
    const dx = b.x + bw - pose.x, dy = b.y + bh - pose.y;
    // Two rectangles are apart if they are along any of their sides' directions.
    return Math.abs(dx) < bw + (l * c + w * n) / 2 - touch && Math.abs(dy) < bh + (l * n + w * c) / 2 - touch
      && Math.abs(dx * cos + dy * sin) < l / 2 + bw * c + bh * n - touch
      && Math.abs(dy * cos - dx * sin) < w / 2 + bw * n + bh * c - touch;
  }

  // Drives the robot along every path being played, about an inch at a time.
  // PL.hits: path name -> { boxes it hits, stretches: [{ seg, from, to }] of the path where it does }
  function findHits() {
    PL.hits = new Map();
    if (!S.config.settings.collisions.on) return;
    const boxes = obstacles();
    for (const seg of PL.timeline.segs) {
      const n = Math.max(60, Math.ceil(seg.len));
      const hit = new Set(), stretches = [];
      let open = null;
      for (let i = 0; i <= n; i++) {
        const f = i / n, pose = { ...posAt(seg, f), h: headingAt(seg, f) };
        const now = boxes.filter((b) => overlaps(pose, b));
        now.forEach((b) => hit.add(b));
        if (!now.length) { open = null; continue; }
        if (!open) stretches.push(open = { seg, from: Math.max(0, f - 0.5 / n) });
        open.to = Math.min(1, f + 0.5 / n);
      }
      if (!hit.size) continue;
      const all = PL.hits.get(seg.path.name) || { boxes: new Set(), stretches: [] };
      hit.forEach((b) => all.boxes.add(b));
      all.stretches.push(...stretches);
      PL.hits.set(seg.path.name, all);
    }
  }

  const boxShape = (b, attrs) => s('rect', { x: b.x, y: flipY(b.y + b.height), width: b.width, height: b.height, ...attrs });

  function hitText(name) {
    const hit = [...PL.hits.get(name).boxes];
    return `Hits ${[hit.some((b) => !b.wall) && 'a collision box', hit.some((b) => b.wall) && 'the wall'].filter(Boolean).join(' and ')}`;
  }

  // The boxes and walls that get hit, and a red glow along the path where it happens.
  function drawHits() {
    const hits = [...PL.hits.values()];
    layers.hits.append(...[...new Set(hits.flatMap((x) => [...x.boxes]))].map((b) => boxShape(b.edge || b, { class: 'hit-box' })),
      ...hits.flatMap((x) => x.stretches).map((r) => s('polyline', { class: 'hit-path', points: slice(r.seg, r.from, r.to).map((q) => `${q.x},${flipY(q.y)}`).join(' ') })));
  }

  // The popup for drawing the boxes. Nothing is kept until Save.
  function openCollisions() {
    const dialog = $('#collisions'), n = size();
    const defaults = JSON.stringify(S.config.defaultCollisions);
    const saved = JSON.stringify(collisionBoxes());
    let boxes = JSON.parse(saved), sel = null, drag = null;
    const undo = [], redo = [];
    const same = () => JSON.stringify(boxes) === saved;
    const snap = (v) => clamp(Math.round(v * 2) / 2, 0, n);

    const layer = s('g');
    const svg = s('svg', { viewBox: `0 0 ${n} ${n}`, tabindex: 0, role: 'img', 'aria-label': 'Field with collision boxes' }, layers.image.cloneNode(), layer);
    const error = h('span', { class: 'error-text', role: 'alert' });
    const unsaved = h('span', { class: 'unsaved', role: 'alert' });
    const trash = h('button', { type: 'button', class: 'icon', title: 'Delete box', 'aria-label': 'Delete box', onclick: () => remove() }, icon('trash'));
    const revert = h('button', { type: 'button', onclick: () => edit(() => { boxes = JSON.parse(defaults); sel = null; }), text: 'Revert to default' });
    const cancel = h('button', { type: 'button', onclick: () => dialog.close(), text: 'Cancel' });

    const draw = () => {
      layer.replaceChildren(...boxes.map((b, i) => boxShape(b, { class: `box${i === sel ? ' sel' : ''}`, 'data-box': i })));
      const b = boxes[sel];
      if (b) {
        for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          layer.append(s('circle', { class: 'corner', 'data-corner': `${cx}${cy}`, cx: b.x + cx * b.width, cy: flipY(b.y + cy * b.height), r: 1.3, style: `cursor: ${cx === cy ? 'nesw' : 'nwse'}-resize` }));
        }
      }
      trash.disabled = !b;
      revert.disabled = JSON.stringify(boxes) === defaults;
      if (same()) { unsaved.textContent = ''; cancel.textContent = 'Cancel'; }
    };
    const note = (before) => { if (JSON.stringify(boxes) !== before) { undo.push(before); redo.length = 0; } };
    const edit = (fn) => { const before = JSON.stringify(boxes); fn(); note(before); draw(); };
    const remove = () => { if (boxes[sel]) edit(() => { boxes.splice(sel, 1); sel = null; }); };
    const step = (from, to) => { if (from.length) { to.push(JSON.stringify(boxes)); boxes = JSON.parse(from.pop()); sel = null; draw(); } };
    const leave = () => {
      if (same()) { dialog.close(); return; }
      unsaved.textContent = 'You have unsaved changes.';
      cancel.textContent = 'Discard';
    };
    const save = async () => {
      try {
        await saveSettings({ collisions: { ...S.config.settings.collisions, boxes: JSON.stringify(boxes) === defaults ? null : boxes } });
        dialog.close();
      } catch (e) { error.textContent = e.message; }
    };

    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || drag) return;
      const q = clientToField(e, svg), before = JSON.stringify(boxes);
      const corner = e.target.dataset.corner, on = e.target.dataset.box;
      if (corner) {
        const b = boxes[sel]; // the opposite corner stays put
        drag = { before, x: corner[0] === '1' ? b.x : b.x + b.width, y: corner[1] === '1' ? b.y : b.y + b.height };
      } else if (on) {
        sel = Number(on);
        drag = { before, move: true, x: boxes[sel].x - q.x, y: boxes[sel].y - q.y };
      } else {
        sel = null;
        drag = { before, add: true, x: snap(q.x), y: snap(q.y) };
      }
      svg.setPointerCapture(e.pointerId);
      draw();
    });
    svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const q = clientToField(e, svg);
      if (drag.move) {
        const b = boxes[sel];
        b.x = clamp(snap(q.x + drag.x), 0, n - b.width);
        b.y = clamp(snap(q.y + drag.y), 0, n - b.height);
      } else {
        const x = snap(q.x), y = snap(q.y);
        const box = { x: Math.min(x, drag.x), y: Math.min(y, drag.y), width: Math.abs(x - drag.x), height: Math.abs(y - drag.y) };
        if (drag.add) { sel = boxes.push(box) - 1; drag.add = false; drag.added = true; } else boxes[sel] = box;
      }
      draw();
    });
    const end = () => {
      if (!drag) return;
      const { before, added } = drag, b = boxes[sel];
      drag = null;
      if (b && (b.width < 1 || b.height < 1)) { boxes = JSON.parse(before); if (added) sel = null; } // a slip of the mouse, not a box
      note(before);
      draw();
    };
    svg.addEventListener('pointerup', end);
    svg.addEventListener('pointercancel', end);

    dialog.oncancel = (e) => { e.preventDefault(); leave(); };
    dialog.onpointerdown = (e) => { if (outside(dialog, e)) leave(); };
    dialog.onkeydown = (e) => {
      if (drag) return;
      const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), b = boxes[sel];
      if (mod && (key === 'z' || key === 'y')) { e.preventDefault(); key === 'y' || e.shiftKey ? step(redo, undo) : step(undo, redo); return; }
      if (!b || mod) return;
      if (key === 'delete' || key === 'backspace') { e.preventDefault(); remove(); return; }
      const [dx, dy] = { arrowleft: [-0.5, 0], arrowright: [0.5, 0], arrowup: [0, 0.5], arrowdown: [0, -0.5] }[key] || [];
      if (dx === undefined) return;
      e.preventDefault();
      edit(() => { b.x = clamp(b.x + dx, 0, n - b.width); b.y = clamp(b.y + dy, 0, n - b.height); });
    };

    setChildren(dialog,
      h('div', { class: 'settings-head' }, h('h2', { text: 'Collisions' }), trash),
      h('p', { class: 'muted', text: 'Drag on the field to add a box.' }),
      svg,
      h('div', { class: 'actions' }, revert, error, unsaved, cancel, h('button', { type: 'button', class: 'primary', onclick: save, text: 'Save' })));
    draw();
    dialog.showModal();
    svg.focus();
  }

  function poseAt(time) {
    const tl = PL.timeline;
    if (!tl || !tl.segs.length) return null;
    let i = tl.segs.findIndex((x) => time < x.t0 + x.dur);
    if (i < 0) i = tl.segs.length - 1;
    let seg = tl.segs[i];
    let f = fractionAt(seg, time - seg.t0);
    // In a wait between two paths the robot stays where the previous one ended.
    if (time < seg.t0 && i > 0) { seg = tl.segs[i - 1]; f = 1; }
    const pos = posAt(seg, f);
    return { x: pos.x, y: pos.y, h: headingAt(seg, f) };
  }

  function renderRobot() {
    layers.robot.replaceChildren();
    const pose = poseAt(PL.time);
    if (!pose) return;
    const hit = S.config.settings.collisions.on && obstacles().some((b) => overlaps(pose, b));
    layers.robot.append(s('g', { transform: `translate(${pose.x},${flipY(pose.y)}) rotate(${-deg(pose.h)})` }, robotShape(`play${hit ? ' hitting' : ''}`)));
  }

  function renderPlayerChrome() {
    const tl = PL.timeline;
    const has = !!tl && tl.segs.length > 0;
    $('#play').textContent = PL.playing ? 'Pause' : 'Play';
    $('#play').disabled = !has;
    $('#scrub').disabled = !has;
    $('#scrub').value = has && tl.total ? Math.round((PL.time / tl.total) * 1000) : 0;
    $('#time').textContent = has ? `${PL.time.toFixed(1)} / ${tl.total.toFixed(1)} s` : '';
  }

  function tick(now) {
    if (!PL.playing) return;
    PL.time += Math.min((now - PL.last) / 1000, 0.1) * PL.rate;
    PL.last = now;
    if (PL.time >= PL.timeline.total) { PL.time = PL.timeline.total; PL.playing = false; }
    renderRobot();
    renderPlayerChrome();
    if (PL.playing) requestAnimationFrame(tick);
  }

  function togglePlay() {
    if (PL.playing) { PL.playing = false; renderPlayerChrome(); return; }
    if (!PL.timeline || !PL.timeline.segs.length) return;
    if (PL.time >= PL.timeline.total) PL.time = 0;
    PL.playing = true;
    PL.last = performance.now();
    requestAnimationFrame(tick);
    renderPlayerChrome();
  }

  function bindPlayer() {
    $('#play').addEventListener('click', togglePlay);
    $('#scrub').addEventListener('input', (e) => {
      PL.playing = false;
      PL.time = (e.target.value / 1000) * (PL.timeline ? PL.timeline.total : 0);
      renderRobot();
      renderPlayerChrome();
    });
    $('#rate').addEventListener('change', (e) => { PL.rate = parseFloat(e.target.value); });
    $('#seq').addEventListener('change', (e) => { PL.seq = e.target.value; PL.time = 0; PL.playing = false; renderAll(); });
  }

  // ---- keyboard -----------------------------------------------------------

  function bindKeys() {
    document.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog[open]')) return;
      if (!S.file) { if (e.key === 'Escape' && (S.newFile || S.rename)) { S.rename = null; cancelName(); } return; }
      const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
      if (e.key === 'Escape') {
        if (S.mode === 'add') setMode('select');
        else { S.selection = null; renderAll(); }
        return;
      }
      if (typing) return;
      if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); togglePlay(); return; }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod || !S.model) return;
      if (e.key.toLowerCase() === 'p' && !readonly()) { setMode(S.mode === 'add' ? 'select' : 'add'); return; }
      if (e.key === 'Enter' && S.mode === 'add') { setMode('select'); return; }
      const sel = S.selection;
      if (!sel || readonly()) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        sel.type === 'path' ? deletePath(sel.name) : deletePoint(sel.name);
      } else if (sel.type === 'point' && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 0.1;
        const dx = { ArrowLeft: -step, ArrowRight: step }[e.key] || 0;
        const dy = { ArrowDown: -step, ArrowUp: step }[e.key] || 0;
        const p = point(sel.name);
        pushUndo();
        p.x = round1(p.x + dx);
        p.y = round1(p.y + dy);
        fitPoint(p);
        changed();
      }
    });
  }

  // ---- app update ---------------------------------------------------------

  // A card in the corner each time the app opens; "Later" leaves a button in the top bar.
  async function watchUpdates() {
    const native = window.pathvizDesktop;
    if (!native || !native.onUpdate) return;
    const card = $('#update'), reopen = $('#update-open');
    let later = false, state = null;
    const render = () => {
      card.hidden = !state || later;
      reopen.hidden = !state || !later;
      if (!state) return;
      const { version, status, manual, percent } = state;
      const text = {
        available: manual ? 'Your browser will download it.' : 'The app will close and reopen when it is done.',
        downloading: `Downloading… ${percent || 0}%`,
        installing: 'Installing. The app will reopen by itself.',
        opened: 'Your browser is downloading it. When it is done, quit Path Visualizer, open the file and drag the app into Applications.',
        failed: "The update didn't work. Check your internet connection and try again.",
      }[status];
      const busy = status === 'downloading' || status === 'installing';
      const go = { available: 'Update', failed: 'Try again', opened: 'Download again' }[status];
      setChildren(card,
        h('strong', { text: `Path Visualizer ${version} is available` }),
        h('p', { class: 'muted', role: 'status', text }),
        !busy && h('div', { class: 'actions' },
          h('button', { type: 'button', onclick: () => { later = true; render(); }, text: status === 'opened' ? 'Close' : 'Later' }),
          h('button', { type: 'button', class: 'primary', onclick: () => native.installUpdate(), text: go })));
    };
    reopen.addEventListener('click', () => { later = false; render(); });
    native.onUpdate((s) => { state = s; render(); });
    const now = await native.updateState();
    if (now) { state = now; render(); }
  }

  // ---- startup ------------------------------------------------------------

  async function init() {
    bindField();
    bindKeys();
    bindPlayer();

    document.addEventListener('pointerdown', () => {
      released = new Promise((r) => { for (const k of ['pointerup', 'pointercancel']) window.addEventListener(k, () => setTimeout(r, 0), { once: true }); });
    }, true);
    document.addEventListener('pointerdown', (e) => { if (S.addMenu && !e.target.closest('.add')) toggleAddMenu(false); });

    $('#back').append(icon('back'));
    $('#back').addEventListener('click', () => closeFile().catch(fail));
    $('#project').addEventListener('click', () => showWelcome().catch(fail));
    $('#open-settings').addEventListener('click', openSettings);
    $('#settings').addEventListener('cancel', (e) => { e.preventDefault(); leaveSettings(); });
    $('#settings').addEventListener('pointerdown', (e) => { if (outside(e.currentTarget, e)) leaveSettings(); });
    $('#confirm').addEventListener('pointerdown', (e) => { if (outside(e.currentTarget, e)) e.currentTarget.close(); });
    // Escape must not close the welcome screen while there is nothing behind it.
    $('#welcome').addEventListener('cancel', (e) => { if (!S.config) e.preventDefault(); });
    window.addEventListener('beforeunload', () => { if (S.saving) save(); });

    connectEvents();
    watchUpdates().catch(() => {});
    const { open } = await api('/project');
    if (!open) { await showWelcome(); return; }
    applyConfig(await api('/config'));
    await startProject();
  }

  init().catch((e) => {
    document.body.prepend(h('p', { class: 'error-text', style: 'padding:16px', text: `Could not start: ${e.message}` }));
  });
})();
