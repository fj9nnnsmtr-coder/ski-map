import * as THREE from 'three';
import { densify } from './geo.js';

export const DIFFICULTY = {
  green: { label: 'Green', color: '#2f9e44', max: 20 },
  blue: { label: 'Blue', color: '#1c7ed6', max: 30 },
  red: { label: 'Red', color: '#e03131', max: 45 },
  black: { label: 'Black', color: '#1f2328', max: Infinity },
};
export const DIFF_ORDER = ['green', 'blue', 'red', 'black'];

/** Difficulty for a gradient in % (downhill positive), roughly following European practice. */
export function gradeOf(g) {
  if (g <= DIFFICULTY.green.max) return 'green';
  if (g <= DIFFICULTY.blue.max) return 'blue';
  if (g <= DIFFICULTY.red.max) return 'red';
  return 'black';
}

/** Smooth curve (centripetal Catmull-Rom) through the clicked points, sampled every `step` metres. */
export function smoothPath(pts, step = 8) {
  if (pts.length < 3) return densify(pts, step);
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
  const n = Math.max(2, Math.ceil(curve.getLength() / step));
  return curve.getSpacedPoints(n).map((v) => [v.x, v.z]);
}

/**
 * Profile of a path: heights, distances, gradient per point (smoothed over ±15 m),
 * difficulty share by length, and overall stats.
 */
export function profile(path, hf) {
  const n = path.length;
  const d = new Float64Array(n), h = new Float64Array(n);
  let len3 = 0;
  for (let k = 0; k < n; k++) {
    h[k] = hf.heightAt(path[k][0], path[k][1]);
    if (k) {
      const dh = Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]);
      d[k] = d[k - 1] + dh;
      len3 += Math.hypot(dh, h[k] - h[k - 1]);
    }
  }
  const horiz = d[n - 1] || 0;
  const grade = new Float64Array(n);
  const cats = new Array(n);
  const share = { green: 0, blue: 0, red: 0, black: 0 };
  for (let k = 0, lo = 0, hi = 0; k < n; k++) {
    while (lo < k && d[k] - d[lo] > 15) lo++;
    while (hi < n - 1 && d[hi] - d[k] < 15) hi++;
    const run = d[hi] - d[lo];
    grade[k] = run > 0 ? ((h[lo] - h[hi]) / run) * 100 : 0;
    cats[k] = gradeOf(Math.abs(grade[k]) * (grade[k] < 0 ? 0.5 : 1)); // uphill bits count as easy
    if (k) share[cats[k]] += d[k] - d[k - 1];
  }
  if (horiz > 0) for (const c in share) share[c] /= horiz;
  // steepest sustained 50 m
  let maxG = 0;
  const win = Math.min(50, horiz);
  for (let i = 0, j = 0; i < n && win > 0; i++) {
    while (j < n - 1 && d[j] - d[i] < win) j++;
    if (d[j] - d[i] >= win * 0.99) maxG = Math.max(maxG, ((h[i] - h[j]) / (d[j] - d[i])) * 100);
  }
  const drop = h[0] - h[n - 1];
  return {
    d, h, grade, cats, share,
    length: len3,
    horizontal: horiz,
    top: Math.max(...h),
    bottom: Math.min(...h),
    drop,
    avg: horiz ? (drop / horiz) * 100 : 0,
    max: maxG,
    uphill: drop < 0,
    // hardest band that covers at least 10% of the run
    suggested: [...DIFF_ORDER].reverse().find((k) => share[k] >= 0.1) || gradeOf(maxG),
  };
}

const hexToRaw = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const VERT = /* glsl */ `
attribute vec3 aCol;
varying vec2 vUv;
varying vec3 vCol;
void main() { vUv = uv; vCol = aCol; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = /* glsl */ `
uniform float uWidth;
uniform float uSel;
uniform float uTime;
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vCol;
void main() {
  float e = abs(vUv.x - 0.5) * 2.0;
  vec3 c = vCol;
  c *= 0.96 + 0.04 * sin(vUv.x * uWidth * 1.4);
  float chev = fract((vUv.y - e * uWidth * 0.35) / 80.0);
  c = mix(c, mix(c, vec3(1.0), 0.4), smoothstep(0.0, 0.02, chev) * (1.0 - smoothstep(0.07, 0.09, chev)) * step(e, 0.65));
  c = mix(c, vec3(1.0), smoothstep(0.78, 0.86, e) * 0.85);   // white edge, like a groomed run
  float pulse = uSel * (0.5 + 0.5 * sin(uTime * 5.0));
  c = mix(c, vec3(1.0), pulse * 0.3);
  float a = (1.0 - smoothstep(0.93, 1.0, e)) * uOpacity;
  gl_FragColor = vec4(c, a);
}`;

/**
 * Draped ribbon mesh for a path. If `colorByGrade`, each point is tinted by its local steepness.
 */
export function pisteMesh(path, prof, width, hf, base, { color, colorByGrade = false, selected = false, opacity = 1, time }) {
  const across = [0, 0.2, 0.5, 0.8, 1];
  const positions = [], uvs = [], cols = [], index = [];
  const flat = hexToRaw(color || '#1c7ed6');
  for (let k = 0; k < path.length; k++) {
    const prev = path[Math.max(0, k - 1)], next = path[Math.min(path.length - 1, k + 1)];
    let tx = next[0] - prev[0], tz = next[1] - prev[1];
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const col = colorByGrade ? hexToRaw(DIFFICULTY[prof.cats[k]].color) : flat;
    for (const u of across) {
      const off = (u - 0.5) * width;
      const x = path[k][0] - tz * off, z = path[k][1] + tx * off;
      positions.push(x, hf.heightAt(x, z) - base + 1.6, z);
      uvs.push(u, prof.d[k]);
      cols.push(...col);
    }
    if (k > 0) {
      const r0 = (k - 1) * across.length, r1 = k * across.length;
      for (let a = 0; a < across.length - 1; a++) index.push(r0 + a, r1 + a, r0 + a + 1, r0 + a + 1, r1 + a, r1 + a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aCol', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    uniforms: {
      uWidth: { value: width },
      uSel: { value: selected ? 1 : 0 },
      uTime: time || { value: 0 },
      uOpacity: { value: opacity },
    },
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.renderOrder = 2;
  return mesh;
}
