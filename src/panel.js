import { LIFT_TYPES, liftStats } from './features.js';
import { DIFFICULTY, DIFF_ORDER } from './pistes.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const m = (v) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(2)} km` : `${Math.round(v)} m`);
const alt = (v) => `${Math.round(v).toLocaleString('en-GB')} m`;
const pct = (v) => `${Math.round(v)}%`;
/** Bar showing how much of a run falls in each difficulty band. */
export function breakdownHTML(prof, compact = false) {
  const parts = DIFF_ORDER.filter((k) => prof.share[k] > 0.005);
  const bar = parts.map((k) => `<i style="width:${(prof.share[k] * 100).toFixed(1)}%;background:${DIFFICULTY[k].color}"></i>`).join('');
  const legend = parts.map((k) => `<span><b style="background:${DIFFICULTY[k].color}"></b>${Math.round(prof.share[k] * 100)}% ${DIFFICULTY[k].label.toLowerCase()}</span>`).join('');
  const head = compact
    ? `<div class="bd-head"><strong>${m(prof.length)}</strong> · ${m(Math.abs(prof.drop))} ${prof.drop >= 0 ? 'down' : 'up'} · grade <strong style="color:${DIFFICULTY[prof.suggested].color === '#1f2328' ? '#1f2328' : DIFFICULTY[prof.suggested].color}">${DIFFICULTY[prof.suggested].label}</strong></div>`
    : '<div class="bd-title">Steepness along the run</div>';
  return `<div class="breakdown">${head}<div class="bd-bar">${bar}</div><div class="bd-legend">${legend}</div></div>`;
}

const mins = (s) => `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')} s`;

/** Right-hand panel: feature list, or properties of the selected feature. */
export class Panel {
  constructor(el, store, ctx) {
    this.el = el;
    this.store = store;
    this.ctx = ctx; // { layer, hf }
    el.addEventListener('click', (e) => this.onClick(e));
    el.addEventListener('change', (e) => this.onChange(e));
    el.addEventListener('input', (e) => this.onInput(e));
  }

  render() {
    const f = this.store.get(this.store.selected);
    this.el.innerHTML = f ? this.details(f) : this.list();
  }

  list() {
    const fs = this.store.features;
    const pistes = fs.filter((f) => f.type === 'piste');
    const lifts = fs.filter((f) => f.type === 'lift');
    const total = pistes.reduce((s, f) => s + (this.ctx.layer.path(f).prof?.length || 0), 0);
    const row = (f) => {
      const color = f.type === 'piste' ? DIFFICULTY[f.difficulty]?.color : LIFT_TYPES[f.liftType]?.color;
      const sub = f.type === 'piste' ? DIFFICULTY[f.difficulty]?.label : LIFT_TYPES[f.liftType]?.label;
      return `<button class="row" data-select="${esc(f.id)}"><span class="swatch ${f.type}" style="background:${color}"></span><span class="row-name">${esc(f.name)}</span><span class="row-sub">${esc(sub)}</span></button>`;
    };
    if (!fs.length) {
      return `<div class="sec"><h2>Your resort</h2>
        <p class="empty">Nothing drawn yet.</p>
        <ol class="steps">
          <li>Pick <b>Lift</b> (L) and click a bottom station, then a top station.</li>
          <li>Pick <b>Piste</b> (P) and click points from the top down. Press Enter to finish.</li>
          <li>Switch between <b>2D</b> and <b>3D</b> at any time.</li>
        </ol></div>`;
    }
    return `<div class="sec"><h2>Your resort</h2>
      <div class="kpis"><div><b>${pistes.length}</b><span>pistes</span></div><div><b>${(total / 1000).toFixed(1)}</b><span>km of pistes</span></div><div><b>${lifts.length}</b><span>lifts</span></div></div></div>
      ${lifts.length ? `<div class="sec"><h3>Lifts</h3>${lifts.map(row).join('')}</div>` : ''}
      ${pistes.length ? `<div class="sec"><h3>Pistes</h3>${pistes.map(row).join('')}</div>` : ''}`;
  }

  details(f) {
    const xz = this.ctx.layer.xz(f);
    let body = '';
    if (f.type === 'piste') {
      const s = this.ctx.layer.path(f).prof;
      body = `
        <label class="field"><span>Difficulty</span>
          <div class="diff">${Object.entries(DIFFICULTY).map(([k, d]) => `<button data-diff="${k}" class="${f.difficulty === k ? 'on' : ''}" style="--c:${d.color}" title="${d.label}">${d.label}</button>`).join('')}</div></label>
        <label class="field"><span>Width <em>${f.width || 40} m</em></span><input type="range" min="15" max="90" step="5" value="${f.width || 40}" data-prop="width"></label>
        ${s ? `${breakdownHTML(s)}<table class="stats">
          <tr><td>Length</td><td>${m(s.length)}</td></tr>
          <tr><td>Top / bottom</td><td>${alt(s.top)} / ${alt(s.bottom)}</td></tr>
          <tr><td>Vertical drop</td><td>${m(s.drop)}</td></tr>
          <tr><td>Average gradient</td><td>${pct(s.avg)}</td></tr>
          <tr><td>Steepest 50 m</td><td>${pct(s.max)}</td></tr>
        </table>
        <p class="hint ${s.suggested !== f.difficulty ? 'warn' : ''}">From its steepness, this run would usually be graded <b>${DIFFICULTY[s.suggested].label.toLowerCase()}</b>.${s.suggested !== f.difficulty ? ` <button class="link" data-diff="${s.suggested}">Use ${DIFFICULTY[s.suggested].label.toLowerCase()}</button>` : ''}</p>
        ${s.uphill ? `<p class="hint warn">This piste goes uphill overall. <button class="link" data-act="reverse">Reverse direction</button></p>` : ''}` : '<p class="hint">Add at least two points.</p>'}`;
    } else {
      const s = liftStats(xz, this.ctx.hf, f.liftType);
      body = `
        <label class="field"><span>Type</span><select data-prop="liftType">${Object.entries(LIFT_TYPES).map(([k, t]) => `<option value="${k}" ${f.liftType === k ? 'selected' : ''}>${t.label}</option>`).join('')}</select></label>
        ${s ? `<table class="stats">
          <tr><td>Length</td><td>${m(s.length)}</td></tr>
          <tr><td>Bottom / top</td><td>${alt(s.bottom)} / ${alt(s.top)}</td></tr>
          <tr><td>Vertical rise</td><td>${m(s.rise)}</td></tr>
          <tr><td>Average gradient</td><td>${pct(s.gradient)}</td></tr>
          <tr><td>Ride time</td><td>${mins(s.ride)}</td></tr>
        </table>
        ${s.rise < 0 ? `<p class="hint warn">The top station is lower than the bottom one. <button class="link" data-act="reverse">Swap stations</button></p>` : ''}` : ''}`;
    }
    return `<div class="sec">
      <button class="back" data-act="back">← All features</button>
      <label class="field"><span>Name</span><input type="text" value="${esc(f.name)}" data-prop="name" maxlength="40"></label>
      ${body}
      <div class="actions">
        <button data-act="reverse">Reverse</button>
        <button class="danger" data-act="delete">Delete</button>
      </div>
      <p class="tip">Drag the white points to reshape. Double-click a point to remove it.</p>
    </div>`;
  }

  update(mut) {
    const id = this.store.selected;
    this.store.commit((fs) => {
      const f = fs.find((x) => x.id === id);
      if (f) mut(f, fs);
    });
  }

  onClick(e) {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.select) this.store.select(t.dataset.select);
    else if (t.dataset.diff) this.update((f) => (f.difficulty = t.dataset.diff));
    else if (t.dataset.act === 'back') this.store.select(null);
    else if (t.dataset.act === 'reverse') this.update((f) => f.points.reverse());
    else if (t.dataset.act === 'delete') {
      const id = this.store.selected;
      this.store.commit((fs) => fs.splice(fs.findIndex((x) => x.id === id), 1));
    }
  }

  onChange(e) {
    const p = e.target.dataset.prop;
    if (p === 'name') this.update((f) => (f.name = e.target.value.trim() || f.name));
    if (p === 'liftType') this.update((f) => (f.liftType = e.target.value));
    if (p === 'width') this.update((f) => (f.width = Number(e.target.value)));
  }

  onInput(e) {
    if (e.target.dataset.prop === 'width') e.target.previousElementSibling.querySelector('em').textContent = `${e.target.value} m`;
  }
}
