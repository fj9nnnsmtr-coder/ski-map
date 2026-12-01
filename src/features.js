import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { DIFFICULTY, smoothPath, profile, pisteMesh } from './pistes.js';
import { LIFT_TYPES, liftType, liftLayout, liftModel } from './lifts.js';
import { BUILDINGS, buildingModel } from './buildings.js';

export { DIFFICULTY } from './pistes.js';
export { LIFT_TYPES } from './lifts.js';

export function liftStats(xz, hf, typeKey) {
  if (xz.length < 2) return null;
  const t = LIFT_TYPES[typeKey] || LIFT_TYPES.chair;
  const [a, b] = xz;
  const ha = hf.heightAt(a[0], a[1]), hb = hf.heightAt(b[0], b[1]);
  const horiz = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const rise = hb - ha;
  const slopeLen = Math.hypot(horiz, rise);
  return {
    horizontal: horiz,
    length: slopeLen,
    bottom: ha,
    top: hb,
    rise,
    gradient: horiz ? (rise / horiz) * 100 : 0,
    ride: slopeLen / t.speed,
    capacity: Math.round((t.seats * t.speed * 3600) / t.gap),
  };
}

function makeLabel(text, color, cls = '') {
  const el = document.createElement('div');
  el.className = 'map-label ' + cls;
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = color;
  el.append(dot, document.createTextNode(text));
  return new CSS2DObject(el);
}

const hitMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

/** Builds and caches the 3D objects for pistes, lifts and buildings. */
export class FeatureLayer {
  constructor(parent, hf, proj, base) {
    this.hf = hf;
    this.proj = proj;
    this.base = base;
    this.group = new THREE.Group();
    this.group.name = 'features';
    parent.add(this.group);
    this.cache = new Map();
    this.paths = new Map();
    this.layouts = new Map();
    this.time = { value: 0 };
    this.draft = null;
  }

  xz(f) {
    return f.points.map(([lon, lat]) => this.proj.toXZ(lon, lat));
  }

  /** Smoothed centre line + profile of a piste (cached). */
  path(f) {
    const key = JSON.stringify(f.points);
    let e = this.paths.get(f.id);
    if (!e || e.key !== key) {
      const path = smoothPath(this.xz(f));
      e = { key, path, prof: path.length > 1 ? profile(path, this.hf) : null };
      if (f.id !== 'draft') this.paths.set(f.id, e);
    }
    return e;
  }

  /** Pylons, cable lines and carrier loop of a lift (cached). */
  layout(f) {
    const key = JSON.stringify(f.points) + f.liftType;
    let e = this.layouts.get(f.id);
    if (!e || e.key !== key) {
      const xz = this.xz(f);
      e = { key, layout: xz.length > 1 ? liftLayout(xz, this.hf, this.base, liftType(f)) : null };
      if (f.id !== 'draft') this.layouts.set(f.id, e);
    }
    return e.layout;
  }

  sync(features, selectedId, showLabels) {
    const seen = new Set();
    for (const f of features) {
      const sel = f.id === selectedId;
      const key = JSON.stringify(f) + sel;
      let e = this.cache.get(f.id);
      if (!e || e.key !== key) {
        if (e) this.dispose(e);
        e = { key, obj: this.build(f, sel) };
        this.cache.set(f.id, e);
        this.group.add(e.obj);
      }
      if (e.obj.userData.label) e.obj.userData.label.visible = showLabels;
      seen.add(f.id);
    }
    for (const [id, e] of this.cache) {
      if (seen.has(id)) continue;
      this.dispose(e);
      this.cache.delete(id);
      this.paths.delete(id);
      this.layouts.delete(id);
    }
  }

  dispose(e) {
    e.obj.traverse((o) => {
      if (o.userData.shared) return;
      if (o.geometry) o.geometry.dispose();
      if (o.isCSS2DObject) o.element.remove();
    });
    this.group.remove(e.obj);
  }

  build(f, selected, opacity = 0.95) {
    const g = new THREE.Group();
    g.userData.fid = f.id;
    const xz = this.xz(f);
    if (f.type === 'piste') this.buildPiste(g, f, xz, selected, opacity);
    else if (f.type === 'lift') this.buildLift(g, f, xz, selected);
    else if (f.type === 'building') this.buildBuilding(g, f, xz, selected);
    if (selected) this.addHandles(g, f, xz);
    return g;
  }

  buildPiste(g, f, xz, selected, opacity) {
    if (xz.length < 2) return;
    const { path, prof } = this.path(f);
    g.add(pisteMesh(path, prof, f.width || 40, this.hf, this.base, {
      color: DIFFICULTY[f.difficulty]?.color,
      colorByGrade: !!f.colorByGrade,
      selected,
      opacity,
      time: this.time,
    }));
    if (f.name) {
      const [x, z] = path[0];
      const label = makeLabel(f.name, DIFFICULTY[f.difficulty]?.color || '#1c7ed6');
      label.position.set(x, this.hf.heightAt(x, z) - this.base + 25, z);
      g.add(label);
      g.userData.label = label;
    }
  }

  buildLift(g, f, xz, selected) {
    const type = liftType(f);
    if (xz.length < 2) return;
    const layout = this.layout(f);
    g.add(liftModel(f, layout, type, this.hf, this.base, selected));
    const [a, b] = xz;
    const hit = new THREE.Mesh(new THREE.BoxGeometry(34, 34, layout.L), hitMaterial);
    hit.position.set((a[0] + b[0]) / 2, (layout.ca + layout.cb) / 2, (a[1] + b[1]) / 2);
    hit.lookAt(b[0], layout.cb, b[1]);
    g.add(hit);
    if (f.name) {
      const label = makeLabel(f.name, type.color, 'lift');
      label.position.set(b[0], layout.cb + 30, b[1]);
      g.add(label);
      g.userData.label = label;
    }
  }

  buildBuilding(g, f, xz, selected) {
    const info = BUILDINGS[f.kind];
    const [x, z] = xz[0];
    const model = buildingModel(f.kind);
    model.position.set(x, this.hf.heightAt(x, z) - this.base, z);
    model.rotation.y = ((f.rot || 0) * Math.PI) / 180;
    if (selected) model.scale.setScalar(1.06);
    g.add(model);
    const label = makeLabel(f.name, info.color, 'building');
    label.position.set(x, this.hf.heightAt(x, z) - this.base + 34, z);
    g.add(label);
    g.userData.label = label;
  }

  addHandles(g, f, xz) {
    xz.forEach(([x, z], idx) => {
      const el = document.createElement('div');
      el.className = 'handle' + (idx === 0 && f.type !== 'building' ? ' first' : '');
      el.dataset.fid = f.id;
      el.dataset.idx = idx;
      el.title = f.type === 'piste' ? 'Drag to move · double-click to delete' : 'Drag to move';
      const h = new CSS2DObject(el);
      h.position.set(x, this.hf.heightAt(x, z) - this.base + 3, z);
      g.add(h);
    });
  }

  /** Temporary feature shown while drawing. */
  setDraft(f) {
    if (this.draft) { this.dispose({ obj: this.draft }); this.draft = null; }
    if (!f) return;
    this.draft = this.build(f, false, 0.75);
    this.draft.userData.fid = null;
    this.group.add(this.draft);
  }

  /** Corridors where trees are cleared. */
  corridors(features) {
    const out = [];
    for (const f of features) {
      const xz = this.xz(f);
      if (f.type === 'building') { out.push({ pts: [xz[0], xz[0]], half: BUILDINGS[f.kind].radius }); continue; }
      if (xz.length < 2) continue;
      if (f.type === 'piste') out.push({ pts: this.path(f).path, half: (f.width || 40) / 2 + 8 });
      if (f.type === 'lift') {
        out.push({ pts: xz, half: liftType(f).sep / 2 + 14 });
        out.push({ pts: [xz[0], xz[0]], half: 26 }, { pts: [xz[1], xz[1]], half: 26 });
      }
    }
    return out;
  }
}
