import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { densify } from './geo.js';

export const DIFFICULTY = {
  green: { label: 'Green', color: '#2f9e44' },
  blue: { label: 'Blue', color: '#1c7ed6' },
  red: { label: 'Red', color: '#e03131' },
  black: { label: 'Black', color: '#1f2328' },
};

export const LIFT_TYPES = {
  chair: { label: 'Chairlift', color: '#f59f00', spacing: 170, speed: 5, cable: 12 },
  gondola: { label: 'Gondola', color: '#e8590c', spacing: 280, speed: 6, cable: 16 },
  drag: { label: 'Drag lift', color: '#748089', spacing: 75, speed: 3, cable: 6 },
};

/** Suggested difficulty from the steepest sustained gradient (%), roughly following European practice. */
export function suggestDifficulty(maxGradient) {
  if (maxGradient <= 20) return 'green';
  if (maxGradient <= 30) return 'blue';
  if (maxGradient <= 45) return 'red';
  return 'black';
}

export function pisteStats(xz, hf) {
  if (xz.length < 2) return null;
  const P = densify(xz, 5);
  const d = [0], h = [hf.heightAt(P[0][0], P[0][1])];
  let len3 = 0;
  for (let k = 1; k < P.length; k++) {
    const dh = Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]);
    const hk = hf.heightAt(P[k][0], P[k][1]);
    d.push(d[k - 1] + dh);
    len3 += Math.hypot(dh, hk - h[k - 1]);
    h.push(hk);
  }
  const horiz = d[d.length - 1];
  const drop = h[0] - h[h.length - 1];
  let maxG = 0;
  const win = Math.min(50, horiz);
  for (let i = 0, j = 0; i < P.length; i++) {
    while (j < P.length - 1 && d[j] - d[i] < win) j++;
    if (d[j] - d[i] >= win * 0.99 && win > 0) maxG = Math.max(maxG, ((h[i] - h[j]) / (d[j] - d[i])) * 100);
  }
  return {
    length: len3,
    horizontal: horiz,
    top: Math.max(...h),
    bottom: Math.min(...h),
    drop,
    avg: horiz ? (drop / horiz) * 100 : 0,
    max: maxG,
    uphill: drop < 0,
    suggested: suggestDifficulty(maxG),
  };
}

export function liftStats(xz, hf, type) {
  if (xz.length < 2) return null;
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
    ride: slopeLen / (LIFT_TYPES[type]?.speed || 5),
  };
}

const PISTE_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const PISTE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uWidth;
uniform float uSel;
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float e = abs(vUv.x - 0.5) * 2.0;
  vec3 c = uColor;
  // groomed corduroy
  c *= 0.95 + 0.05 * sin(vUv.x * uWidth * 1.6);
  // direction chevrons every 70 m
  float chev = fract((vUv.y - e * uWidth * 0.35) / 70.0);
  c = mix(c, mix(c, vec3(1.0), 0.35), smoothstep(0.0, 0.02, chev) * (1.0 - smoothstep(0.08, 0.1, chev)) * step(e, 0.7));
  // darker border
  c = mix(c, c * 0.55, smoothstep(0.80, 0.92, e));
  float pulse = uSel * (0.5 + 0.5 * sin(uTime * 5.0));
  c = mix(c, vec3(1.0), pulse * 0.3);
  float a = (1.0 - smoothstep(0.94, 1.0, e)) * uOpacity;
  gl_FragColor = vec4(c, a);
}`;

const rawColor = (hex) => new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);

/** Draped ribbon along a polyline, sampling terrain heights. */
function pisteGeometry(xz, width, hf, base) {
  const P = densify(xz, 6);
  const positions = [], uvs = [], index = [];
  let dist = 0;
  const across = [0, 0.25, 0.5, 0.75, 1];
  for (let k = 0; k < P.length; k++) {
    const prev = P[Math.max(0, k - 1)], next = P[Math.min(P.length - 1, k + 1)];
    let tx = next[0] - prev[0], tz = next[1] - prev[1];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    if (k > 0) dist += Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]);
    for (const u of across) {
      const off = (u - 0.5) * width;
      const x = P[k][0] - tz * off, z = P[k][1] + tx * off;
      positions.push(x, hf.heightAt(x, z) - base + 2.0, z);
      uvs.push(u, dist);
    }
    if (k > 0) {
      const r0 = (k - 1) * across.length, r1 = k * across.length;
      for (let a = 0; a < across.length - 1; a++) index.push(r0 + a, r1 + a, r0 + a + 1, r0 + a + 1, r1 + a, r1 + a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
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

export class FeatureLayer {
  constructor(parent, hf, proj, base) {
    this.hf = hf;
    this.proj = proj;
    this.base = base;
    this.group = new THREE.Group();
    this.group.name = 'features';
    parent.add(this.group);
    this.cache = new Map();
    this.time = { value: 0 };
    this.draft = null;
  }

  xz(f) {
    return f.points.map(([lon, lat]) => this.proj.toXZ(lon, lat));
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
    for (const [id, e] of this.cache) if (!seen.has(id)) { this.dispose(e); this.cache.delete(id); }
  }

  dispose(e) {
    e.obj.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && o.material !== hitMaterial && o.material.dispose) o.material.dispose();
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
    if (selected) this.addHandles(g, f, xz);
    return g;
  }

  buildPiste(g, f, xz, selected, opacity) {
    if (xz.length < 2) return;
    const width = f.width || 40;
    const mat = new THREE.ShaderMaterial({
      vertexShader: PISTE_VERT,
      fragmentShader: PISTE_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      uniforms: {
        uColor: { value: rawColor(DIFFICULTY[f.difficulty]?.color || '#1c7ed6') },
        uWidth: { value: width },
        uSel: { value: selected ? 1 : 0 },
        uTime: this.time,
        uOpacity: { value: opacity },
      },
    });
    const mesh = new THREE.Mesh(pisteGeometry(xz, width, this.hf, this.base), mat);
    mesh.renderOrder = 2;
    g.add(mesh);
    if (f.name) {
      const [x, z] = xz[0];
      const label = makeLabel(f.name, DIFFICULTY[f.difficulty]?.color || '#1c7ed6');
      label.position.set(x, this.hf.heightAt(x, z) - this.base + 25, z);
      g.add(label);
      g.userData.label = label;
    }
  }

  buildLift(g, f, xz, selected) {
    const type = LIFT_TYPES[f.liftType] || LIFT_TYPES.chair;
    const hf = this.hf, base = this.base;
    const color = new THREE.Color(type.color);
    const stationMat = new THREE.MeshLambertMaterial({ color, emissive: selected ? color : 0x000000, emissiveIntensity: 0.35 });
    const roofMat = new THREE.MeshLambertMaterial({ color: '#3b3f45' });
    const steelMat = new THREE.MeshLambertMaterial({ color: '#4a4f57' });
    const ground = (x, z) => hf.heightAt(x, z) - base;

    const addStation = (x, z, angle) => {
      const s = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(18, 10, 26), stationMat);
      body.position.y = 5;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(22, 3, 30), roofMat);
      roof.position.y = 11.4;
      s.add(body, roof);
      s.position.set(x, ground(x, z), z);
      s.rotation.y = angle;
      g.add(s);
    };

    if (xz.length < 2) {
      if (xz.length === 1) addStation(xz[0][0], xz[0][1], 0);
      return;
    }
    const [a, b] = xz;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const angle = Math.atan2(b[0] - a[0], b[1] - a[1]);
    addStation(a[0], a[1], angle);
    addStation(b[0], b[1], angle);

    // Cable: straight between stations, with pylons at regular spacing and extra
    // pylons wherever the cable would pass too close to the ground.
    const ca = ground(a[0], a[1]) + type.cable, cb = ground(b[0], b[1]) + type.cable;
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const nP = Math.max(0, Math.round(L / type.spacing) - 1);
    const sup = [{ t: 0, y: ca, station: true }];
    for (let k = 1; k <= nP; k++) {
      const t = k / (nP + 1);
      const [x, z] = at(t);
      sup.push({ t, y: Math.max(ca + (cb - ca) * t, ground(x, z) + type.cable) });
    }
    sup.push({ t: 1, y: cb, station: true });
    for (let guard = 0; guard < 200; guard++) {
      let worst = null;
      for (let k = 1; k < sup.length; k++) {
        const s0 = sup[k - 1], s1 = sup[k];
        const n = Math.ceil(((s1.t - s0.t) * L) / 12);
        for (let q = 1; q < n; q++) {
          const t = s0.t + ((s1.t - s0.t) * q) / n;
          const [x, z] = at(t);
          const gap = s0.y + ((s1.y - s0.y) * (t - s0.t)) / (s1.t - s0.t) - ground(x, z);
          if (gap < type.cable * 0.6 && (!worst || gap < worst.gap)) worst = { k, t, gap, y: ground(x, z) + type.cable };
        }
      }
      if (!worst) break;
      sup.splice(worst.k, 0, { t: worst.t, y: worst.y });
    }
    const cablePts = [];
    const pylonGeo = new THREE.CylinderGeometry(1.4, 2.2, 1, 6);
    for (const sp of sup) {
      const [x, z] = at(sp.t);
      cablePts.push(new THREE.Vector3(x, sp.y, z));
      if (sp.station) continue;
      const gy = ground(x, z);
      const p = new THREE.Mesh(pylonGeo, steelMat);
      p.scale.y = sp.y - gy + 1;
      p.position.set(x, gy + (sp.y - gy + 1) / 2 - 0.5, z);
      g.add(p);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(8, 0.8, 0.8), steelMat);
      arm.position.set(x, sp.y, z);
      arm.rotation.y = angle;
      g.add(arm);
    }
    const path = new THREE.CurvePath();
    for (let k = 1; k < cablePts.length; k++) path.add(new THREE.LineCurve3(cablePts[k - 1], cablePts[k]));
    // Cable drawn with a constant on-screen width so lifts stay readable when zoomed out.
    const lg = new LineGeometry();
    lg.setPositions(cablePts.flatMap((p) => [p.x, p.y, p.z]));
    const cable = new Line2(lg, new LineMaterial({ color: selected ? type.color : '#2b2f36', linewidth: selected ? 4 : 2.5, worldUnits: false }));
    cable.userData.isCable = true;
    g.add(cable);

    // Cabins / chairs hanging from the cable (static for now).
    const gap = f.liftType === 'gondola' ? 90 : f.liftType === 'chair' ? 45 : 0;
    if (gap) {
      const cabGeo = f.liftType === 'gondola' ? new THREE.BoxGeometry(3, 3.2, 3) : new THREE.BoxGeometry(5, 1, 1.6);
      const cabMat = new THREE.MeshLambertMaterial({ color: type.color });
      const total = path.getLength();
      for (let s = gap / 2; s < total; s += gap) {
        const p = path.getPointAt(s / total);
        const cab = new THREE.Mesh(cabGeo, cabMat);
        cab.position.set(p.x, p.y - (f.liftType === 'gondola' ? 4 : 3), p.z);
        cab.rotation.y = angle;
        g.add(cab);
      }
    }

    // Invisible wide hit box so the lift is easy to click.
    const hit = new THREE.Mesh(new THREE.BoxGeometry(30, 30, L), hitMaterial);
    hit.position.set((a[0] + b[0]) / 2, (ca + cb) / 2, (a[1] + b[1]) / 2);
    hit.lookAt(b[0], cb, b[1]);
    g.add(hit);

    if (f.name) {
      const label = makeLabel(f.name, type.color, 'lift');
      label.position.set(b[0], cb + 25, b[1]);
      g.add(label);
      g.userData.label = label;
    }
  }

  addHandles(g, f, xz) {
    xz.forEach(([x, z], idx) => {
      const el = document.createElement('div');
      el.className = 'handle' + (idx === 0 ? ' first' : '');
      el.dataset.fid = f.id;
      el.dataset.idx = idx;
      el.title = 'Drag to move · double-click to delete';
      const h = new CSS2DObject(el);
      h.position.set(x, this.hf.heightAt(x, z) - this.base + 3, z);
      g.add(h);
    });
  }

  /** Temporary feature shown while drawing. */
  setDraft(f) {
    if (this.draft) { this.dispose({ obj: this.draft }); this.draft = null; }
    if (!f) return;
    this.draft = this.build(f, false, 0.6);
    this.draft.userData.fid = null;
    this.group.add(this.draft);
  }

  /** Corridors where trees are cleared. */
  corridors(features) {
    const out = [];
    for (const f of features) {
      const xz = this.xz(f);
      if (xz.length < 2) continue;
      if (f.type === 'piste') out.push({ pts: xz, half: (f.width || 40) / 2 + 6 });
      if (f.type === 'lift') {
        out.push({ pts: xz, half: 12 });
        out.push({ pts: [xz[0], xz[0]], half: 22 }, { pts: [xz[1], xz[1]], half: 22 });
      }
    }
    return out;
  }
}
