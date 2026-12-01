import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, hash2, smoothstep } from './noise.js';
import { distToSegment } from './geo.js';

const TERRAIN_VERT = /* glsl */ `
attribute float aForest;
varying vec3 vWorld;
varying vec3 vLocal;
varying float vForest;
varying float vDist;
void main() {
  vLocal = position;
  vForest = aForest;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vec4 mv = viewMatrix * w;
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

// Low-poly toy look: one flat colour per facet, soft pastel snow, lavender shade,
// rock on steep facets, greenish ground under forests.
const TERRAIN_FRAG = /* glsl */ `
uniform vec3 uSun;
uniform float uBase;
uniform float uContour;
uniform float uForestTint;
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uFogColor;
varying vec3 vWorld;
varying vec3 vLocal;
varying float vForest;
varying float vDist;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float isoline(float v, float w) {
  float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-4);
  return 1.0 - clamp(d / w, 0.0, 1.0);
}
void main() {
  vec3 nW = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (nW.y < 0.0) nW = -nW;
  vec3 nL = normalize(cross(dFdx(vLocal), dFdy(vLocal)));
  if (nL.y < 0.0) nL = -nL;
  float slope = degrees(acos(clamp(nL.y, 0.0, 1.0)));
  float r = hash(floor(vLocal.xz / 70.0));

  vec3 snow = vec3(0.975, 0.985, 1.0);
  vec3 forestG = mix(vec3(0.86, 0.92, 0.90), vec3(0.56, 0.74, 0.60), uForestTint);
  vec3 rockC = mix(vec3(0.58, 0.54, 0.62), vec3(0.47, 0.44, 0.53), r);
  vec3 base = mix(snow, forestG, smoothstep(0.35, 0.6, vForest));
  base = mix(base, rockC, step(37.0 + (r - 0.5) * 8.0, slope));

  float diff = dot(nW, uSun);
  vec3 shade = mix(vec3(0.50, 0.58, 0.88), vec3(1.0, 0.995, 0.985), smoothstep(-0.15, 0.8, diff));
  // tiny per-facet brightness jitter so the low-poly facets read clearly
  float facet = hash(vec2(floor(diff * 500.0), floor(slope * 20.0)));
  vec3 c = base * shade * (0.965 + 0.05 * facet);

  float h = vLocal.y + uBase;
  c = mix(c, vec3(0.36, 0.43, 0.6), uContour * (isoline(h / 50.0, 1.0) * 0.15 + isoline(h / 250.0, 1.5) * 0.4));
  c = mix(c, uFogColor, smoothstep(uFogNear, uFogFar, vDist) * 0.8);
  gl_FragColor = vec4(c, 1.0);
}`;

export const SUN = new THREE.Vector3(-0.55, 0.75, -0.45).normalize(); // light from the north-west

function forestAt(resort, x, z, h, slope) {
  const n1 = fbm(x / 900, z / 900, 4, 11);
  const n2 = fbm(x / 260, z / 260, 3, 23);
  const alt = 1 - smoothstep(resort.treeline - 150, resort.treeline + 60, h + (n1 - 0.5) * 260);
  const steep = 1 - smoothstep(30, 40, slope);
  const patch = smoothstep(0.36, 0.5, n2 * 0.55 + n1 * 0.45);
  return alt * steep * patch;
}

/** Terrain mesh, layered side walls and the forest. Local metres, y = altitude - base. */
export function buildTerrain(hf, resort, base) {
  const N = hf.N;
  const geo = new THREE.PlaneGeometry(hf.width, hf.depth, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let k = 0; k < N * N; k++) pos.setY(k, hf.h[k] - base);
  geo.computeVertexNormals();
  const forest = new Float32Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x = hf.xOf(j), z = hf.zOf(i);
      forest[i * N + j] = forestAt(resort, x, z, hf.at(i, j), hf.slopeAt(x, z, hf.dx));
    }
  }
  geo.setAttribute('aForest', new THREE.BufferAttribute(forest, 1));

  const uniforms = {
    uBase: { value: base },
    uSun: { value: SUN.clone() },
    uContour: { value: 0 },
    uForestTint: { value: 0 },
    uFogNear: { value: 1e9 },
    uFogFar: { value: 2e9 },
    uFogColor: { value: new THREE.Color(0.83, 0.89, 0.94) },
  };
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG, uniforms }));
  mesh.name = 'terrain';
  return { mesh, skirt: buildSkirt(hf, base), trees: buildForest(hf, resort, base), uniforms };
}

/** Side walls like a slice of cake: snow, soil, rock. */
function buildSkirt(hf, base) {
  const N = hf.N;
  const positions = [], colors = [];
  const bands = [
    { c: new THREE.Color('#f4f7fb'), top: (s) => s, bot: (s) => s - 10 },
    { c: new THREE.Color('#9a7354'), top: (s) => s - 10, bot: (s) => Math.min(s - 30, -140) },
    { c: new THREE.Color('#6d6377'), top: (s) => Math.min(s - 30, -140), bot: () => -320 },
  ];
  const edges = [(k) => [0, k], (k) => [k, N - 1], (k) => [N - 1, N - 1 - k], (k) => [N - 1 - k, 0]];
  for (const edge of edges) {
    for (let k = 0; k < N - 1; k++) {
      const [i0, j0] = edge(k), [i1, j1] = edge(k + 1);
      const ax = hf.xOf(j0), az = hf.zOf(i0), bx = hf.xOf(j1), bz = hf.zOf(i1);
      const sa = hf.at(i0, j0) - base, sb = hf.at(i1, j1) - base;
      for (const b of bands) {
        const quad = [[ax, b.top(sa), az], [ax, b.bot(sa), az], [bx, b.top(sb), bz], [bx, b.top(sb), bz], [ax, b.bot(sa), az], [bx, b.bot(sb), bz]];
        for (const p of quad) { positions.push(...p); colors.push(b.c.r, b.c.g, b.c.b); }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, flatShading: true }));
  m.name = 'skirt';
  return m;
}

/** Gives a geometry a single vertex colour (non-indexed, ready for merging). */
export function colored(geo, hex) {
  const c = new THREE.Color(hex);
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) arr.set([c.r, c.g, c.b], k * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Chunky low-poly fir with a snowy tip. */
export function treeGeometry() {
  return mergeGeometries([
    colored(new THREE.CylinderGeometry(0.9, 1.2, 3, 5).translate(0, 1.5, 0), '#6b4a33'),
    colored(new THREE.ConeGeometry(7, 11, 6).translate(0, 8, 0), '#2e6a4c'),
    colored(new THREE.ConeGeometry(5.2, 9, 6).translate(0, 14, 0), '#3b7d57'),
    colored(new THREE.ConeGeometry(3, 5.5, 6).translate(0, 19.5, 0), '#f2f6fa'),
  ]);
}

function buildForest(hf, resort, base) {
  const spots = [];
  const N = hf.N;
  for (let i = 0; i < N - 1; i++) {
    for (let j = 0; j < N - 1; j++) {
      for (let t = 0; t < 3; t++) {
        const x = hf.xOf(j) + hash2(i, j, 6 + t * 7) * hf.dx;
        const z = hf.zOf(i) + hash2(i, j, 7 + t * 7) * hf.dz;
        const h = hf.heightAt(x, z);
        const f = forestAt(resort, x, z, h, hf.slopeAt(x, z, 20));
        if (f < 0.25 || hash2(i, j, 5 + t * 7) > f * 0.8) continue;
        spots.push({ x, z, y: h - base - 0.8, s: 0.75 + hash2(i, j, 8 + t) * 0.55, r: hash2(i, j, 9 + t) * 6.28, t: hash2(i, j, 10 + t) });
      }
    }
  }
  const mesh = new THREE.InstancedMesh(treeGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), spots.length);
  mesh.name = 'trees';
  const col = new THREE.Color();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p3 = new THREE.Vector3(), s3 = new THREE.Vector3();

  /** Re-places trees, leaving corridors open along pistes, lift lines and buildings. */
  function update(corridors) {
    const cell = 200;
    const buckets = new Map();
    for (const c of corridors) {
      for (let k = 1; k < c.pts.length; k++) {
        const s = { a: c.pts[k - 1], b: c.pts[k], half: c.half };
        const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - s.half) / cell), x1 = Math.floor((Math.max(s.a[0], s.b[0]) + s.half) / cell);
        const z0 = Math.floor((Math.min(s.a[1], s.b[1]) - s.half) / cell), z1 = Math.floor((Math.max(s.a[1], s.b[1]) + s.half) / cell);
        for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
          const key = gx + ',' + gz;
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key).push(s);
        }
      }
    }
    let n = 0;
    for (const p of spots) {
      const list = buckets.get(Math.floor(p.x / cell) + ',' + Math.floor(p.z / cell));
      if (list && list.some((s) => distToSegment(p.x, p.z, s.a[0], s.a[1], s.b[0], s.b[1]) < s.half)) continue;
      q.setFromAxisAngle(up, p.r);
      m.compose(p3.set(p.x, p.y, p.z), q, s3.set(p.s, p.s * (0.9 + p.t * 0.3), p.s));
      mesh.setMatrixAt(n, m);
      mesh.setColorAt(n, col.setRGB(0.85 + p.t * 0.25, 0.9 + p.t * 0.15, 0.85 + p.t * 0.2));
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }
  update([]);
  return { mesh, update, total: spots.length };
}
