import './style.css';
import * as THREE from 'three';
import { RESORTS } from './resorts.js';
import { makeProjection } from './geo.js';
import { loadHeights, fallbackHeights, HeightField, resample } from './terrain.js';
import { buildTerrain, SUN } from './terrainMesh.js';
import { FeatureLayer, liftStats } from './features.js';
import { smoothPath, profile } from './pistes.js';
import { Viewport } from './viewport.js';
import { Store, newId } from './store.js';
import { Panel, breakdownHTML } from './panel.js';
import { Game } from './game.js';
import { Sim } from './sim.js';
import { LIFT_TYPES } from './lifts.js';
import { BUILDINGS } from './buildings.js';

const $ = (s) => document.querySelector(s);
const resort = RESORTS.courchevel;
const proj = makeProjection(resort.bbox);

const HINTS = {
  select: 'Click a piste or lift to edit it. 3D: drag to orbit, right-drag to pan, scroll to zoom. 2D: drag to pan, scroll to zoom.',
  piste: 'Click points from the top of the run downwards. Enter or double-click to finish · Backspace removes the last point · Esc cancels.',
  lift: 'Click the bottom station, then the top station.',
  build: 'Click to place. Press R to rotate the selected building.',
};

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

async function getTerrain() {
  if (!new URLSearchParams(location.search).has('placeholder')) {
    try {
      return await withTimeout(loadHeights(resort, (p) => ($('#loading i').style.width = `${p * 100}%`)), 25000);
    } catch (err) {
      console.warn('Real terrain unavailable, using placeholder:', err);
    }
  }
  return fallbackHeights(resort);
}

async function main() {
  const vp = new Viewport($('#viewport'));
  const data = await getTerrain();
  const G = resort.gameGrid;
  const hf = new HeightField(resample(data.heights, data.N, G), G, proj);
  const base = Math.floor(hf.min / 100) * 100;
  if (data.source !== 'real') $('#banner').hidden = false;

  // World: everything that is stretched by the relief exaggeration.
  const world = new THREE.Group();
  vp.scene.add(world);
  const terrain = buildTerrain(hf, resort, base);
  world.add(terrain.mesh, terrain.skirt, terrain.trees.mesh);

  vp.scene.add(new THREE.HemisphereLight('#eef3ff', '#7d848f', 2.2));
  const sun = new THREE.DirectionalLight('#fff6ea', 2.0);
  sun.position.copy(SUN).multiplyScalar(5000);
  vp.scene.add(sun);

  const store = new Store(`ski-map:${resort.id}`);
  const layer = new FeatureLayer(world, hf, proj, base);
  const game = new Game(world, layer);
  const sim = new Sim(game, layer, hf, base, world);
  const panel = new Panel($('#panel'), store, { layer, hf, game });

  const ui = { kind: null, rot: 0, tool: 'select', labels: true, contours: false, draft: [], cursor: null, drag: null, mouse: { x: 0, y: 0 } };
  const toLL = ([x, z]) => proj.toLonLat(x, z);

  // ---- relief, view mode, overlays ----
  function setExag(v) {
    world.scale.y = v;
  }
  function applyModeLook() {
    const is2d = vp.mode === '2d';
    terrain.uniforms.uContour.value = ui.contours ? (is2d ? 1 : 0.5) : 0;
    terrain.uniforms.uFogNear.value = is2d ? 1e9 : 9000;
    terrain.uniforms.uFogFar.value = is2d ? 2e9 : 32000;
    terrain.uniforms.uForestTint.value = is2d ? 0.85 : 0;
    terrain.trees.mesh.visible = !is2d;
    document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.view === vp.mode));
  }
  function setMode(m) {
    vp.setMode(m);
    applyModeLook();
  }

  // Initial camera: look at the slopes from the north (they mostly face north).
  const [sx, sz] = proj.toXZ(resort.start.lon, resort.start.lat);
  setExag(Number($('#exag').value));
  vp.controls.target.set(sx, (hf.heightAt(sx, sz) - base) * world.scale.y, sz);
  vp.persp.position.set(sx + 600, vp.controls.target.y + 3400, sz - 5600);
  vp.view2d.cx = sx;
  vp.view2d.cz = sz;
  vp.update2d();
  applyModeLook();

  // ---- picking ----
  function pickTerrain(cx, cy) {
    const ray = vp.setNdc(cx, cy);
    const o = ray.origin, d = ray.direction;
    if (vp.mode === '2d') return hf.inside(o.x, o.z) ? [o.x, o.z] : null;
    const ex = world.scale.y;
    const gap = (t) => o.y + d.y * t - (hf.heightAt(o.x + d.x * t, o.z + d.z * t) - base) * ex;
    let t = 0, g = gap(0);
    if (g < 0) return null;
    while (t < 150000) {
      const t2 = t + Math.max(2, g * 0.2);
      const g2 = gap(t2);
      if (g2 < 0) {
        let lo = t, hi = t2;
        for (let k = 0; k < 24; k++) {
          const mid = (lo + hi) / 2;
          if (gap(mid) > 0) lo = mid; else hi = mid;
        }
        const x = o.x + d.x * hi, z = o.z + d.z * hi;
        return hf.inside(x, z) ? [x, z] : null;
      }
      t = t2;
      g = g2;
    }
    return null;
  }
  function pickFeature(cx, cy) {
    for (const hit of vp.pickObjects(cx, cy, layer.group.children)) {
      let o = hit.object;
      while (o && !o.userData.fid) o = o.parent;
      if (o?.userData.fid) return o.userData.fid;
    }
    return null;
  }

  // ---- drawing ----
  function showDraft() {
    const pts = ui.cursor ? [...ui.draft, ui.cursor] : ui.draft;
    updateChip(pts);
    if (!ui.draft.length) return layer.setDraft(null);
    if (ui.tool === 'piste') layer.setDraft({ id: 'draft', type: 'piste', difficulty: 'blue', width: 40, colorByGrade: true, points: pts.map(toLL) });
    if (ui.tool === 'lift') layer.setDraft({ id: 'draft', type: 'lift', liftType: ui.kind, points: pts.map(toLL) });
  }
  function showGhost() {
    if (ui.tool !== 'build' || !ui.cursor) return layer.setDraft(null);
    layer.setDraft({ id: 'draft', type: 'building', kind: ui.kind, name: BUILDINGS[ui.kind].label, rot: ui.rot, points: [toLL(ui.cursor)] });
  }
  function placeBuilding(p) {
    const info = BUILDINGS[ui.kind];
    const f = { id: newId(), type: 'building', kind: ui.kind, name: store.nextName(info.label), rot: ui.rot, points: [toLL(p)] };
    store.commit((fs) => fs.push(f));
    store.select(f.id);
  }
  function cancelDraft() {
    ui.draft = [];
    layer.setDraft(null);
    updateChip([]);
  }
  // Live steepness read-out next to the cursor while drawing a piste.
  function updateChip(pts) {
    const chip = $('#drawChip');
    if (ui.tool !== 'piste' || pts.length < 2 || !ui.draft.length) return (chip.hidden = true);
    chip.innerHTML = breakdownHTML(profile(smoothPath(pts), hf), true);
    chip.hidden = false;
    const r = $('#viewport').getBoundingClientRect();
    const x = Math.min(ui.mouse.x - r.left + 18, r.width - chip.offsetWidth - 8);
    const y = Math.min(ui.mouse.y - r.top + 18, r.height - chip.offsetHeight - 8);
    chip.style.transform = `translate(${x}px, ${y}px)`;
  }
  function finishPiste() {
    const pts = ui.draft.filter((p, k, a) => k === 0 || Math.hypot(p[0] - a[k - 1][0], p[1] - a[k - 1][1]) > 3);
    cancelDraft();
    if (pts.length < 2) return;
    const s = profile(smoothPath(pts), hf);
    const f = { id: newId(), type: 'piste', name: store.nextName('Piste'), difficulty: s.suggested, width: 40, points: pts.map(toLL) };
    store.commit((fs) => fs.push(f));
    store.select(f.id);
  }
  function finishLift() {
    let pts = ui.draft.slice(0, 2);
    cancelDraft();
    if (liftStats(pts, hf, ui.kind).rise < 0) pts = pts.reverse(); // lifts go up
    const names = { button: 'Button', chair: 'Chairlift', gondola: 'Gondola' };
    const f = { id: newId(), type: 'lift', name: store.nextName(names[ui.kind]), liftType: ui.kind, points: pts.map(toLL) };
    store.commit((fs) => fs.push(f));
    store.select(f.id);
  }

  function setTool(t, kind) {
    cancelDraft();
    ui.tool = t;
    ui.kind = kind || null;
    document.querySelectorAll('.tools button[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t && (b.dataset.kind || null) === ui.kind));
    $('#viewport').dataset.tool = t;
    $('#hint').textContent = HINTS[t];
  }

  // ---- pointer input on the map ----
  const canvas = vp.renderer.domElement;
  let down = null;
  canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY, b: e.button }));
  canvas.addEventListener('pointerup', (e) => {
    if (!down || down.b !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return (down = null);
    down = null;
    if (ui.tool === 'select') return store.select(pickFeature(e.clientX, e.clientY));
    const p = pickTerrain(e.clientX, e.clientY);
    if (!p) return;
    if (ui.tool === 'build') return placeBuilding(p);
    ui.draft.push(p);
    if (ui.tool === 'lift' && ui.draft.length === 2) return finishLift();
    showDraft();
  });
  canvas.addEventListener('dblclick', () => {
    if (ui.tool === 'piste' && ui.draft.length >= 2) finishPiste();
  });

  let hoverQueued = null;
  window.addEventListener('pointermove', (e) => {
    if (ui.drag) return dragTo(e);
    if (e.target !== canvas) return;
    ui.mouse = { x: e.clientX, y: e.clientY };
    hoverQueued = e;
  });
  vp.onFrame.push(() => {
    if (!hoverQueued) return;
    const e = hoverQueued;
    hoverQueued = null;
    const p = pickTerrain(e.clientX, e.clientY);
    ui.cursor = p;
    if (ui.draft.length) showDraft();
    if (ui.tool === 'build') showGhost();
    if (p) {
      $('#cursor').textContent = `Altitude ${Math.round(hf.heightAt(p[0], p[1])).toLocaleString('en-GB')} m · slope ${Math.round(Math.tan((hf.slopeAt(p[0], p[1]) * Math.PI) / 180) * 100)}%`;
    } else $('#cursor').textContent = '';
  });

  // ---- dragging points ----
  const labelLayer = vp.labels.domElement;
  labelLayer.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.handle');
    if (!h || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    store.snapshot();
    ui.drag = { fid: h.dataset.fid, idx: Number(h.dataset.idx) };
    vp.lock(true);
  });
  function dragTo(e) {
    const p = pickTerrain(e.clientX, e.clientY);
    const f = store.get(ui.drag.fid);
    if (!p || !f) return;
    f.points[ui.drag.idx] = toLL(p);
    store.live();
  }
  window.addEventListener('pointerup', () => {
    if (!ui.drag) return;
    ui.drag = null;
    vp.lock(false);
    refreshTrees(true);
  });
  labelLayer.addEventListener('dblclick', (e) => {
    const h = e.target.closest('.handle');
    if (!h) return;
    const f = store.get(h.dataset.fid);
    if (!f || f.type !== 'piste' || f.points.length <= 2) return;
    const idx = Number(h.dataset.idx);
    store.commit((fs) => fs.find((x) => x.id === f.id).points.splice(idx, 1));
  });

  // ---- keyboard ----
  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? store.redo() : store.undo(); }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); return store.redo(); }
    if (mod) return;
    const k = e.key;
    if (k === 'Escape') return ui.draft.length ? cancelDraft() : store.select(null);
    if (k === 'Enter' && ui.tool === 'piste') return finishPiste();
    if (k === 'Backspace' || k === 'Delete') {
      e.preventDefault();
      if (ui.draft.length) { ui.draft.pop(); return showDraft(); }
      if (store.selected) { const id = store.selected; store.commit((fs) => fs.splice(fs.findIndex((x) => x.id === id), 1)); }
      return;
    }
    if (k.toLowerCase() === 'r') {
      if (ui.tool === 'build') { ui.rot = (ui.rot + 45) % 360; return showGhost(); }
      const f = store.get(store.selected);
      if (f?.type === 'building') store.commit((fs) => (fs.find((x) => x.id === f.id).rot = ((f.rot || 0) + 45) % 360));
      return;
    }
    const map = { v: ['select'], p: ['piste'], l: ['lift', 'chair'] };
    if (map[k.toLowerCase()]) return setTool(...map[k.toLowerCase()]);
    if (k === '2') return setMode('2d');
    if (k === '3') return setMode('3d');
  });

  // ---- top bar ----
  document.querySelectorAll('.tools button[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool, b.dataset.kind)));
  document.querySelectorAll('#viewSeg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.view)));
  $('#exag').addEventListener('input', (e) => setExag(Number(e.target.value)));
  $('#contours').addEventListener('change', (e) => { ui.contours = e.target.checked; applyModeLook(); });
  $('#labels').addEventListener('change', (e) => { ui.labels = e.target.checked; refresh(); });
  $('#undo').addEventListener('click', () => store.undo());
  $('#redo').addEventListener('click', () => store.redo());
  $('#export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ ...store.toJSON(), resort: resort.id }, null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${resort.id}-resort.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#import').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      if (!Array.isArray(json.features)) throw new Error('No features array');
      store.commit((fs) => fs.splice(0, fs.length, ...json.features));
      store.select(null);
    } catch (err) {
      alert(`Couldn't import this file: ${err.message}`);
    }
  });

  // ---- refresh ----
  let treeSig = '', treeTimer = null;
  function refreshTrees(now) {
    const sig = JSON.stringify(store.features.map((f) => [f.type, f.points, f.width]));
    if (sig === treeSig) return;
    clearTimeout(treeTimer);
    const run = () => { treeSig = sig; terrain.trees.update(layer.corridors(store.features)); };
    if (now) run(); else treeTimer = setTimeout(run, 120);
  }
  function refresh() {
    layer.sync(store.features, store.selected, ui.labels);
    game.sync(store.features);
    sim.sync(store.features);
    panel.render();
    if (!ui.drag) refreshTrees();
    $('#undo').disabled = !store.past.length;
    $('#redo').disabled = !store.future.length;
  }
  store.on(refresh);
  refresh();
  setTool('select');

  $('#loading').hidden = true;
  let last = performance.now();
  const loop = () => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    layer.time.value = now / 1000;
    game.update(dt);
    sim.update(dt);
    vp.render();
    requestAnimationFrame(loop);
  };
  loop();

  // Handy for debugging from the console.
  window.skiMap = { store, vp, hf, layer, game, sim, setMode, setTool, terrain, world };

  // ---- game HUD ----
  const setSpeed = (v) => {
    sim.setSpeed(v);
    document.querySelectorAll('#hudSpeed button').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === v));
  };
  document.querySelectorAll('#hudSpeed button').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || e.target.closest('input, select, textarea, button')) return;
    e.preventDefault();
    setSpeed(sim.speed ? 0 : 1);
  });
  setSpeed(1);
  sim.onDayEnd = (d) => {
    const t = $('#toast');
    t.innerHTML = `<b>Day ${d.day} is over</b><span>${d.visitors} skiers · ${d.sat}% happy · ${d.rides.toLocaleString('en-GB')} lift rides · ${d.runs.toLocaleString('en-GB')} runs</span>`;
    t.hidden = false;
    clearTimeout(t._timer);
    t._timer = setTimeout(() => (t.hidden = true), 7000);
  };
  const satColor = (v) => (v >= 70 ? '#2b8a3e' : v >= 45 ? '#e67700' : '#c92a2a');
  setInterval(() => {
    const st = sim.stats();
    $('#hudDay').textContent = `Day ${sim.day}`;
    $('#hudTime').textContent = sim.clock();
    $('#hudSkiers').textContent = st.on;
    $('#hudQueue').textContent = st.queued;
    $('#hudToday').textContent = `${st.today}${st.target ? ' / ' + st.target : ''}`;
    const sat = $('#hudSat');
    sat.textContent = st.sat == null ? '–' : `${Math.round(st.sat)}%`;
    sat.style.color = st.sat == null ? '' : satColor(st.sat);
    $('#alerts').innerHTML = sim.alerts().map((a) => `<div>${a.replace(/</g, '&lt;')}</div>`).join('');
    if (store.selected) {
      const live = sim.live(store.selected);
      document.querySelectorAll('#panel [data-live]').forEach((el) => {
        const v = live[el.dataset.live];
        el.textContent = v == null ? '–' : el.dataset.live === 'queue' ? `${v} skiers` : `${v}`;
      });
    }
  }, 250);
}

main().catch((err) => {
  console.error(err);
  $('#loading').innerHTML = `<p>Something went wrong while starting: ${String(err.message).replace(/</g, '&lt;')}</p>`;
});
