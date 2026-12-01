import { fbm, smoothstep } from './noise.js';

// Public "Terrarium" elevation tiles (Terrain Tiles on AWS Open Data, originally by Mapzen).
// Each PNG pixel encodes height = R*256 + G + B/256 - 32768 metres.
const TILE_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

const lon2tx = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2ty = (lat, z) => {
  const p = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(p) + 1 / Math.cos(p)) / Math.PI) / 2) * 2 ** z;
};

async function decodeTile(url) {
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error(`Tile ${url} -> HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const canvas = new OffscreenCanvas(256, 256);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, 256, 256).data;
  const out = new Float32Array(256 * 256);
  for (let k = 0; k < out.length; k++) out[k] = d[k * 4] * 256 + d[k * 4 + 1] + d[k * 4 + 2] / 256 - 32768;
  return out;
}

/** Downloads the elevation tiles covering the resort and resamples them to a grid x grid heightmap (row 0 = north). */
export async function loadHeights(resort, onProgress = () => {}) {
  const { bbox, zoom: z, grid: N } = resort;
  const tx0 = Math.floor(lon2tx(bbox.w, z)), tx1 = Math.floor(lon2tx(bbox.e, z));
  const ty0 = Math.floor(lat2ty(bbox.n, z)), ty1 = Math.floor(lat2ty(bbox.s, z));
  const nx = tx1 - tx0 + 1, ny = ty1 - ty0 + 1;
  const W = nx * 256, H = ny * 256;
  const comp = new Float32Array(W * H);
  let done = 0;
  const jobs = [];
  for (let ty = 0; ty < ny; ty++) {
    for (let tx = 0; tx < nx; tx++) {
      jobs.push(
        decodeTile(TILE_URL(z, tx0 + tx, ty0 + ty)).then((tile) => {
          for (let py = 0; py < 256; py++) comp.set(tile.subarray(py * 256, py * 256 + 256), (ty * 256 + py) * W + tx * 256);
          onProgress(++done / jobs.length);
        })
      );
    }
  }
  await Promise.all(jobs);

  const sample = (x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const v = (a, b) => comp[Math.min(H - 1, Math.max(0, b)) * W + Math.min(W - 1, Math.max(0, a))];
    return (
      v(x0, y0) * (1 - fx) * (1 - fy) + v(x0 + 1, y0) * fx * (1 - fy) +
      v(x0, y0 + 1) * (1 - fx) * fy + v(x0 + 1, y0 + 1) * fx * fy
    );
  };
  const heights = new Float32Array(N * N);
  for (let i = 0; i < N; i++) {
    const lat = bbox.n - ((bbox.n - bbox.s) * i) / (N - 1);
    const py = (lat2ty(lat, z) - ty0) * 256;
    for (let j = 0; j < N; j++) {
      const lon = bbox.w + ((bbox.e - bbox.w) * j) / (N - 1);
      heights[i * N + j] = sample((lon2tx(lon, z) - tx0) * 256, py);
    }
  }
  return { heights, N, source: 'real' };
}

/** Procedural alpine terrain, used when the real tiles can't be downloaded. */
export function fallbackHeights(resort) {
  const N = resort.grid;
  const heights = new Float32Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const x = j / N, y = i / N;
      const ridge = 1 - Math.abs(fbm(x * 3, y * 3, 5, 7) * 2 - 1);
      let h = 1000 + 1700 * Math.pow(fbm(x * 2.2 + 3, y * 2.2, 5, 3), 1.25) + 450 * ridge * ridge;
      h += 900 * smoothstep(0.2, 0.95, y); // higher to the south, like Courchevel
      h -= 700 * Math.exp(-((y - 0.06) ** 2) / 0.015); // valley along the north edge
      heights[i * N + j] = h;
    }
  }
  return { heights, N, source: 'placeholder' };
}

/** Height lookups in local metres (see geo.js). */
export class HeightField {
  constructor(heights, N, proj) {
    this.h = heights;
    this.N = N;
    this.width = proj.width;
    this.depth = proj.depth;
    this.dx = this.width / (N - 1);
    this.dz = this.depth / (N - 1);
    let mn = Infinity, mx = -Infinity;
    for (const v of heights) { if (v < mn) mn = v; if (v > mx) mx = v; }
    this.min = mn;
    this.max = mx;
  }
  at(i, j) {
    const N = this.N;
    return this.h[Math.min(N - 1, Math.max(0, i)) * N + Math.min(N - 1, Math.max(0, j))];
  }
  /** Height matching the rendered mesh exactly (same triangle split as THREE.PlaneGeometry). */
  heightAt(x, z) {
    const gx = (x + this.width / 2) / this.dx, gz = (z + this.depth / 2) / this.dz;
    const j = Math.min(this.N - 2, Math.max(0, Math.floor(gx))), i = Math.min(this.N - 2, Math.max(0, Math.floor(gz)));
    const fx = Math.min(1, Math.max(0, gx - j)), fz = Math.min(1, Math.max(0, gz - i));
    const tl = this.at(i, j), tr = this.at(i, j + 1), bl = this.at(i + 1, j), br = this.at(i + 1, j + 1);
    if (fx + fz <= 1) return tl + (tr - tl) * fx + (bl - tl) * fz;
    return br + (bl - br) * (1 - fx) + (tr - br) * (1 - fz);
  }
  /** Slope in degrees at a point. */
  slopeAt(x, z, e = 12) {
    const hx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const hz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return (Math.atan(Math.hypot(hx, hz)) * 180) / Math.PI;
  }
  inside(x, z) {
    return Math.abs(x) <= this.width / 2 && Math.abs(z) <= this.depth / 2;
  }
  xOf(j) { return -this.width / 2 + j * this.dx; }
  zOf(i) { return -this.depth / 2 + i * this.dz; }
}

/** Bilinear resample of an N x N grid to G x G (used for the low-poly game terrain). */
export function resample(heights, N, G) {
  const out = new Float32Array(G * G);
  const k = (N - 1) / (G - 1);
  for (let i = 0; i < G; i++) {
    const y = i * k, y0 = Math.min(N - 2, Math.floor(y)), fy = y - y0;
    for (let j = 0; j < G; j++) {
      const x = j * k, x0 = Math.min(N - 2, Math.floor(x)), fx = x - x0;
      const a = heights[y0 * N + x0], b = heights[y0 * N + x0 + 1];
      const c = heights[(y0 + 1) * N + x0], d = heights[(y0 + 1) * N + x0 + 1];
      out[i * G + j] = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
    }
  }
  return out;
}
