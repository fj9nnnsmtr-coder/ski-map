import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { colored } from './terrainMesh.js';

// speed in m/s (real), spacing between pylons, cable height on the line and in stations,
// distance between up/down cables,
// gap between carriers along the loop, seats per carrier.
export const LIFT_TYPES = {
  button: { label: 'Button lift', color: '#12a37f', speed: 3.5, spacing: 80, cable: 7.5, station: 7.5, sep: 4.5, gap: 16, seats: 1 },
  chair: { label: 'Detachable chairlift', color: '#f59f00', speed: 5, spacing: 200, cable: 13, station: 5.6, sep: 7, gap: 36, seats: 4 },
  gondola: { label: 'Gondola', color: '#e8590c', speed: 6, spacing: 320, cable: 18, station: 8.2, sep: 8, gap: 64, seats: 8 },
};
export const liftType = (f) => LIFT_TYPES[f.liftType] || (f.liftType === 'drag' ? LIFT_TYPES.button : LIFT_TYPES.chair);

/** People per hour the lift can carry (at real speed). */
export const capacity = (t) => Math.round((t.seats * t.speed * 3600) / t.gap);

/**
 * Geometry of a lift line: supports (pylons), the two cable lines and the closed loop
 * the carriers travel on (up on one side, down on the other).
 */
export function liftLayout(xz, hf, base, type) {
  const [a, b] = xz;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const perp = [-dir[1], dir[0]];
  const angle = Math.atan2(dir[0], dir[1]);
  const ground = (x, z) => hf.heightAt(x, z) - base;
  const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const ca = ground(a[0], a[1]) + type.station, cb = ground(b[0], b[1]) + type.station;

  const nP = Math.max(0, Math.round(L / type.spacing) - 1);
  const sup = [{ t: 0, y: ca, station: true }];
  for (let k = 1; k <= nP; k++) {
    const t = k / (nP + 1);
    const [x, z] = at(t);
    sup.push({ t, y: Math.max(ca + (cb - ca) * t, ground(x, z) + type.cable) });
  }
  sup.push({ t: 1, y: cb, station: true });
  // add pylons wherever the cable would come too close to the ground
  for (let guard = 0; guard < 200; guard++) {
    let worst = null;
    for (let k = 1; k < sup.length; k++) {
      const s0 = sup[k - 1], s1 = sup[k];
      const n = Math.ceil(((s1.t - s0.t) * L) / 10);
      for (let q = 1; q < n; q++) {
        const t = s0.t + ((s1.t - s0.t) * q) / n;
        if (t * L < 45 || (1 - t) * L < 45) continue; // cable climbs out of the stations
        const [x, z] = at(t);
        const gap = s0.y + ((s1.y - s0.y) * (t - s0.t)) / (s1.t - s0.t) - ground(x, z);
        if (gap < type.cable * 0.65 && (!worst || gap < worst.gap)) worst = { k, t, gap, y: ground(x, z) + type.cable };
      }
    }
    if (!worst) break;
    sup.splice(worst.k, 0, { t: worst.t, y: worst.y });
  }
  for (const s of sup) [s.x, s.z] = at(s.t);

  const off = type.sep / 2;
  const up = sup.map((s) => new THREE.Vector3(s.x + perp[0] * off, s.y, s.z + perp[1] * off));
  const down = sup.map((s) => new THREE.Vector3(s.x - perp[0] * off, s.y, s.z - perp[1] * off)).reverse();
  const pts = [...up, ...down, up[0].clone()];
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + pts[k].distanceTo(pts[k - 1]));
  return { a, b, L, dir, perp, angle, sup, up, down, loop: { pts, cum, len: cum[cum.length - 1] }, upLen: cum[up.length - 1], ca, cb };
}

const _v = new THREE.Vector3();
/** Point on the carrier loop at distance s; also returns the heading. */
export function loopPoint(layout, s, out = new THREE.Vector3()) {
  const { pts, cum, len } = layout.loop;
  s = ((s % len) + len) % len;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid; else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  out.lerpVectors(pts[lo], pts[hi], (s - cum[lo]) / seg);
  _v.subVectors(pts[hi], pts[lo]);
  return { p: out, heading: Math.atan2(_v.x, _v.z), up: s < layout.upLen };
}

// ---------- static models ----------
const M = {
  steel: new THREE.MeshLambertMaterial({ color: '#5c6470', flatShading: true }),
  concrete: new THREE.MeshLambertMaterial({ color: '#b9b4ad', flatShading: true }),
  wall: new THREE.MeshLambertMaterial({ color: '#f3efe8', flatShading: true }),
  dark: new THREE.MeshLambertMaterial({ color: '#39404b', flatShading: true }),
  snow: new THREE.MeshLambertMaterial({ color: '#f7f9fc', flatShading: true }),
};
const box = (w, h, d, mat, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
};
const wheel = (r, mat, y, z) => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.8, 16), mat);
  m.position.set(0, y, z);
  return m;
};

/** Station: local +z points along the lift line (up the hill), x across. */
function station(kind, top, type, color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshLambertMaterial({ color, flatShading: true });
  const c = type.station, wr = type.sep / 2 + 0.6;
  const wz = top ? 1 : -1; // bullwheel sits at the far end
  if (kind === 'button') {
    if (!top) g.add(box(7, 6, 7, M.wall, -7, 3, -2), box(8, 1.2, 8.4, paint, -7, 6.6, -2), box(8.6, 0.5, 9, M.snow, -7, 7.4, -2));
    g.add(box(1.2, c + 1, 1.2, M.steel, 0, (c + 1) / 2, wz * 4), wheel(wr, paint, c, wz * 4));
  } else if (kind === 'chair') {
    g.add(box(18, 1.2, 30, M.concrete, 0, 0.6, 0));
    g.add(box(1.6, c + 2.5, 1.6, M.steel, -type.sep / 2 - 3, (c + 2.5) / 2, -9), box(1.6, c + 2.5, 1.6, M.steel, type.sep / 2 + 3, (c + 2.5) / 2, 9));
    g.add(box(type.sep + 5, 2.2, 24, paint, 0, c + 1.6, 0));
    g.add(box(type.sep + 8, 0.7, 27, M.dark, 0, c + 3.1, 0), box(type.sep + 8.4, 0.4, 27.4, M.snow, 0, c + 3.6, 0));
    g.add(wheel(wr, M.dark, c + 0.4, wz * 11));
  } else {
    g.add(box(28, 1.5, 40, M.concrete, 0, 0.75, 0));
    for (const s of [-1, 1]) g.add(box(3, c + 3, 32, M.wall, s * (type.sep / 2 + 5), (c + 3) / 2, 0));
    g.add(box(type.sep + 13, 3, 32, paint, 0, c + 3.5, 0));
    g.add(box(type.sep + 16, 1.2, 35, M.dark, 0, c + 5.6, 0), box(type.sep + 16.4, 0.5, 35.4, M.snow, 0, c + 6.4, 0));
    g.add(wheel(wr, M.dark, c + 0.5, wz * 13));
  }
  return g;
}

function pylon(kind, height, type) {
  const g = new THREE.Group();
  const arm = type.sep + (kind === 'button' ? 1.5 : 3);
  if (kind === 'button') {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, height, 6), M.steel);
    p.position.y = height / 2;
    g.add(p, box(arm, 0.5, 0.5, M.steel, 0, height, 0));
  } else if (kind === 'chair') {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.7, height, 8), M.steel);
    p.position.y = height / 2;
    g.add(p, box(arm, 1, 1.2, M.steel, 0, height + 0.3, 0));
    for (const s of [-1, 1]) g.add(box(1.6, 0.5, 3, M.dark, (s * type.sep) / 2, height - 0.3, 0));
  } else {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 3.6, height, 4), M.steel);
    p.rotation.y = Math.PI / 4;
    p.position.y = height / 2;
    g.add(p, box(arm, 1.4, 2, M.steel, 0, height + 0.5, 0));
  }
  return g;
}

/** Stations, pylons and cables of one lift (everything that doesn't move). */
export function liftModel(f, layout, type, hf, base, selected) {
  const g = new THREE.Group();
  const kind = f.liftType in LIFT_TYPES ? f.liftType : 'chair';
  const color = type.color;
  const ground = (x, z) => hf.heightAt(x, z) - base;
  for (const [pt, top] of [[layout.a, false], [layout.b, true]]) {
    const s = station(kind, top, type, color);
    s.position.set(pt[0], ground(pt[0], pt[1]), pt[1]);
    s.rotation.y = layout.angle;
    g.add(s);
  }
  for (const s of layout.sup) {
    if (s.station) continue;
    const gy = ground(s.x, s.z);
    const p = pylon(kind, s.y - gy + 0.4, type);
    p.position.set(s.x, gy - 0.4, s.z);
    p.rotation.y = layout.angle;
    g.add(p);
  }
  for (const line of [layout.up, layout.down]) {
    const lg = new LineGeometry();
    lg.setPositions(line.flatMap((p) => [p.x, p.y + 0.3, p.z]));
    g.add(new Line2(lg, new LineMaterial({ color: selected ? color : '#2b2f36', linewidth: selected ? 3.5 : 2, worldUnits: false })));
  }
  return g;
}

// ---------- carriers (instanced, animated by the game) ----------
/** Returns { frame, body } geometries hanging below the cable attach point (y = 0), facing +z. */
export function carrierGeometries(kind, type) {
  if (kind === 'button') {
    const len = type.station - 1.6;
    return {
      frame: new THREE.CylinderGeometry(0.15, 0.15, len, 4).translate(0, -len / 2, 0),
      body: new THREE.CylinderGeometry(0.9, 0.9, 0.35, 8).translate(0, -len, 0),
    };
  }
  if (kind === 'gondola') {
    return {
      frame: mergeGeometries([
        new THREE.BoxGeometry(0.4, 2.6, 0.4).translate(0, -1.3, 0),
        new THREE.CylinderGeometry(1.7, 2.1, 0.5, 8).translate(0, -2.8, 0),
        new THREE.CylinderGeometry(2.12, 2.12, 1.3, 8).translate(0, -4.0, 0),
      ]),
      body: new THREE.CylinderGeometry(2.1, 1.9, 3.6, 8).translate(0, -4.6, 0),
    };
  }
  return {
    frame: mergeGeometries([
      new THREE.BoxGeometry(0.3, 3.4, 0.3).translate(0, -1.7, 0),
      new THREE.BoxGeometry(5.8, 0.25, 0.25).translate(0, -3.4, -0.9),
      new THREE.BoxGeometry(5.6, 0.2, 0.2).translate(0, -2.4, 0.9),
    ]),
    body: mergeGeometries([
      new THREE.BoxGeometry(5.6, 0.5, 1.8).translate(0, -3.9, 0),
      new THREE.BoxGeometry(5.6, 1.9, 0.4).translate(0, -3.0, -0.95),
    ]),
  };
}

export { colored };
