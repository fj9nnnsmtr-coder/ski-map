// Local metric frame centred on the resort bbox.
// x = metres east, z = metres south (so north is -z), y = altitude.
export function makeProjection(bbox) {
  const lat0 = (bbox.n + bbox.s) / 2;
  const lon0 = (bbox.w + bbox.e) / 2;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const kz = 110574;
  return {
    lat0,
    lon0,
    width: (bbox.e - bbox.w) * kx,
    depth: (bbox.n - bbox.s) * kz,
    toXZ: (lon, lat) => [(lon - lon0) * kx, -(lat - lat0) * kz],
    toLonLat: (x, z) => [round6(lon0 + x / kx), round6(lat0 - z / kz)],
  };
}

const round6 = (v) => Math.round(v * 1e6) / 1e6;

export function densify(pts, step) {
  if (pts.length < 2) return pts.slice();
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1];
    const [bx, bz] = pts[i];
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
}

export function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}
