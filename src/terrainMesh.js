import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm, hash2, smoothstep } from './noise.js';
import { densify, distToSegment } from './geo.js';

const TERRAIN_VERT = /* glsl */ `
uniform float uBase;
attribute float aSlope;
attribute float aForest;
varying vec3 vNormal0;
varying float vH;
varying float vSlope;
varying float vForest;
varying vec2 vXZ;
varying float vDist;
void main() {
  vNormal0 = normal;
  vH = position.y + uBase;
  vSlope = aSlope;
  vForest = aForest;
  vXZ = position.xz;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

// Stylised winter look: white snow with cool blue shading, rock on steep faces,
// greyer ground under forests, contour lines, light distance haze.
const TERRAIN_FRAG = /* glsl */ `
uniform vec3 uSun;
uniform float uExag;
uniform float uContour;
uniform float uForestTint;
uniform float uFogNear;
uniform float uFogFar;
uniform vec3 uFogColor;
varying vec3 vNormal0;
varying float vH;
varying float vSlope;
varying float vForest;
varying vec2 vXZ;
varying float vDist;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float isoline(float v, float w) {
  float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-4);
  return 1.0 - clamp(d / w, 0.0, 1.0);
}
void main() {
  vec3 n = normalize(vec3(vNormal0.x, vNormal0.y / uExag, vNormal0.z));
  float diff = clamp(dot(n, uSun), 0.0, 1.0);
  float sky = 0.55 + 0.45 * n.y;
  float nz = noise(vXZ / 70.0) * 0.6 + noise(vXZ / 19.0) * 0.4;

  float rock = smoothstep(32.0, 42.0, vSlope + (nz - 0.5) * 12.0);
  vec3 snow = vec3(0.965, 0.975, 1.0);
  vec3 rockC = mix(vec3(0.40, 0.41, 0.46), vec3(0.60, 0.59, 0.60), nz);
  vec3 forestFloor = vec3(0.76, 0.81, 0.83);
  vec3 base = mix(snow, forestFloor, vForest * 0.75);
  base = mix(base, vec3(0.35, 0.55, 0.40), vForest * uForestTint * smoothstep(0.2, 0.6, vForest));
  base = mix(base, rockC, rock);

  vec3 shadowTint = vec3(0.58, 0.67, 0.87);
  vec3 light = shadowTint * sky * 0.80 + vec3(1.0, 0.96, 0.90) * diff * 0.62;
  vec3 c = base * light;

  float minor = isoline(vH / 50.0, 1.0);
  float major = isoline(vH / 250.0, 1.5);
  c = mix(c, vec3(0.33, 0.40, 0.55), uContour * (minor * 0.16 + major * 0.42));

  float fog = smoothstep(uFogNear, uFogFar, vDist);
  c = mix(c, uFogColor, fog * 0.8);
  gl_FragColor = vec4(c, 1.0);
}`;

export const SUN = new THREE.Vector3(-0.55, 0.75, -0.45).normalize(); // light from the north-west, map convention

/**
 * Builds the terrain mesh, its side walls (diorama look) and the forest.
 * Everything is in local metres with y = altitude - base.
 */
export function buildTerrain(hf, resort, base) {
  const N = hf.N;
  const geo = new THREE.PlaneGeometry(hf.width, hf.depth, N - 1, N - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let k = 0; k < N * N; k++) pos.setY(k, hf.h[k] - base);
  geo.computeVertexNormals();

  // Slope (degrees) and a forest mask per vertex.
  const slope = new Float32Array(N * N);
  const forest = new Float32Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const hx = (hf.at(i, j + 1) - hf.at(i, j - 1)) / (2 * hf.dx);
      const hz = (hf.at(i + 1, j) - hf.at(i - 1, j)) / (2 * hf.dz);
      const s = (Math.atan(Math.hypot(hx, hz)) * 180) / Math.PI;
      slope[i * N + j] = s;
      const x = hf.xOf(j), z = hf.zOf(i), h = hf.at(i, j);
      const n1 = fbm(x / 900, z / 900, 4, 11);
      const n2 = fbm(x / 260, z / 260, 3, 23);
      const alt = 1 - smoothstep(resort.treeline - 150, resort.treeline + 60, h + (n1 - 0.5) * 260);
      const steep = 1 - smoothstep(30, 40, s);
      const patch = smoothstep(0.36, 0.5, n2 * 0.55 + n1 * 0.45);
      forest[i * N + j] = alt * steep * patch;
    }
  }
  geo.setAttribute('aSlope', new THREE.BufferAttribute(slope, 1));
  geo.setAttribute('aForest', new THREE.BufferAttribute(forest, 1));

  const uniforms = {
    uBase: { value: base },
    uSun: { value: SUN.clone() },
    uExag: { value: 1 },
    uContour: { value: 1 },
    uForestTint: { value: 0 },
    uFogNear: { value: 1e9 },
    uFogFar: { value: 2e9 },
    uFogColor: { value: new THREE.Color(0.875, 0.905, 0.935) },
  };
  const mesh = new THREE.Mesh(
    geo,
    new THREE.ShaderMaterial({ vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG, uniforms })
  );
  mesh.name = 'terrain';

  const skirt = buildSkirt(hf, base);
  const trees = buildForest(hf, forest, base);
  return { mesh, skirt, trees, uniforms, forest };
}

function buildSkirt(hf, base) {
  const N = hf.N;
  const bottom = -260;
  const positions = [];
  const colors = [];
  const top = new THREE.Color('#8d7866');
  const low = new THREE.Color('#5f5248');
  const edges = [
    (k) => [0, k],
    (k) => [k, N - 1],
    (k) => [N - 1, N - 1 - k],
    (k) => [N - 1 - k, 0],
  ];
  for (const edge of edges) {
    for (let k = 0; k < N - 1; k++) {
      const [i0, j0] = edge(k);
      const [i1, j1] = edge(k + 1);
      const a = [hf.xOf(j0), hf.at(i0, j0) - base, hf.zOf(i0)];
      const b = [hf.xOf(j1), hf.at(i1, j1) - base, hf.zOf(i1)];
      const quad = [a, [a[0], bottom, a[2]], b, b, [a[0], bottom, a[2]], [b[0], bottom, b[2]]];
      for (const p of quad) {
        positions.push(...p);
        const c = p[1] === bottom ? low : top;
        colors.push(c.r, c.g, c.b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  m.name = 'skirt';
  return m;
}

function treeGeometry() {
  const lower = new THREE.ConeGeometry(5.2, 11, 7); lower.translate(0, 7.5, 0);
  const upper = new THREE.ConeGeometry(3.6, 8.5, 7); upper.translate(0, 13.5, 0);
  const trunk = new THREE.CylinderGeometry(0.7, 0.9, 2.5, 5); trunk.translate(0, 1.25, 0);
  return mergeGeometries([lower, upper, trunk]);
}

function buildForest(hf, forest, base) {
  const N = hf.N;
  const spots = [];
  for (let i = 1; i < N - 1; i++) {
    for (let j = 1; j < N - 1; j++) {
      const f = forest[i * N + j];
      if (f < 0.15 || hash2(i, j, 5) > f * 0.5) continue;
      const x = hf.xOf(j) + (hash2(i, j, 6) - 0.5) * hf.dx;
      const z = hf.zOf(i) + (hash2(i, j, 7) - 0.5) * hf.dz;
      spots.push({ x, z, y: hf.heightAt(x, z) - base - 0.5, s: 0.75 + hash2(i, j, 8) * 0.6, r: hash2(i, j, 9) * 6.28, t: hash2(i, j, 10) });
    }
  }
  const mesh = new THREE.InstancedMesh(treeGeometry(), new THREE.MeshLambertMaterial({ color: '#ffffff' }), spots.length);
  mesh.name = 'trees';
  const dark = new THREE.Color('#1f4a35'), light = new THREE.Color('#3f7a4c'), col = new THREE.Color();
  spots.forEach((p, k) => mesh.setColorAt(k, col.copy(dark).lerp(light, p.t)));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);

  /** Re-places trees, leaving corridors open along pistes and lift lines. */
  function update(corridors) {
    // corridors: [{pts:[[x,z],...], half:number}]
    const cell = 200;
    const buckets = new Map();
    const segs = [];
    for (const c of corridors) {
      for (let k = 1; k < c.pts.length; k++) {
        const s = { a: c.pts[k - 1], b: c.pts[k], half: c.half };
        segs.push(s);
        const pad = c.half;
        const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - pad) / cell), x1 = Math.floor((Math.max(s.a[0], s.b[0]) + pad) / cell);
        const z0 = Math.floor((Math.min(s.a[1], s.b[1]) - pad) / cell), z1 = Math.floor((Math.max(s.a[1], s.b[1]) + pad) / cell);
        for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
          const key = gx + ',' + gz;
          if (!buckets.has(key)) buckets.set(key, []);
          buckets.get(key).push(s);
        }
      }
    }
    let n = 0;
    for (let k = 0; k < spots.length; k++) {
      const p = spots[k];
      const list = buckets.get(Math.floor(p.x / cell) + ',' + Math.floor(p.z / cell));
      if (list && list.some((s) => distToSegment(p.x, p.z, s.a[0], s.a[1], s.b[0], s.b[1]) < s.half)) continue;
      q.setFromAxisAngle(up, p.r);
      m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(p.s, p.s, p.s));
      mesh.setMatrixAt(n, m);
      mesh.setColorAt(n, col.copy(dark).lerp(light, p.t));
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }
  update([]);
  return { mesh, update, total: spots.length, densify };
}
