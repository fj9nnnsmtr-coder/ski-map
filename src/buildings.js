import * as THREE from 'three';

export const BUILDINGS = {
  parking: { label: 'Parking', color: '#3b5bdb', radius: 48, capacity: 160 },
  restaurant: { label: 'Restaurant', color: '#c92a2a', radius: 28, seats: 40 },
  rental: { label: 'Ski rental', color: '#1971c2', radius: 22, staff: 4 },
};

const mat = (color) => new THREE.MeshLambertMaterial({ color, flatShading: true });
const M = {
  stone: mat('#8f8a92'),
  wood: mat('#b9875a'),
  woodLight: mat('#d6b48c'),
  plaster: mat('#efe6d8'),
  snow: mat('#f7f9fc'),
  dark: mat('#38404a'),
  asphalt: mat('#5d636e'),
  line: mat('#f1f3f5'),
  window: mat('#5b7fa6'),
};

function box(w, h, d, m, x = 0, y = 0, z = 0) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z);
  return b;
}

/** Gabled roof along z, with a snow layer on top. */
function roof(w, d, h, m, y) {
  const g = new THREE.Group();
  const shape = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  geo.translate(0, 0, -d / 2);
  const r = new THREE.Mesh(geo, m);
  const snowGeo = new THREE.ExtrudeGeometry(
    new THREE.Shape([new THREE.Vector2(-w / 2 + 0.6, 0.6), new THREE.Vector2(w / 2 - 0.6, 0.6), new THREE.Vector2(0, h + 0.5)]),
    { depth: d - 0.6, bevelEnabled: false }
  );
  snowGeo.translate(0, 0.2, -(d - 0.6) / 2);
  g.add(r, new THREE.Mesh(snowGeo, M.snow));
  g.position.y = y;
  return g;
}

function chalet(w, d, wallH, wallMat, roofColor) {
  const g = new THREE.Group();
  g.add(box(w + 2, 6, d + 2, M.stone, 0, -1, 0)); // plinth hides the slope underneath
  g.add(box(w, wallH, d, wallMat, 0, 2 + wallH / 2, 0));
  for (let k = -1; k <= 1; k++) g.add(box(2.6, 2.4, 0.3, M.window, k * (w / 3.2), 2 + wallH * 0.55, d / 2 + 0.1));
  g.add(roof(w + 3, d + 3, w * 0.42, mat(roofColor), 2 + wallH));
  return g;
}

function parking() {
  const g = new THREE.Group();
  g.add(box(86, 6, 60, M.stone, 0, -1.2, 0), box(84, 0.6, 58, M.asphalt, 0, 2, 0));
  for (let k = -4; k <= 4; k++) for (const z of [-14, 14]) g.add(box(0.5, 0.1, 11, M.line, k * 8.5, 2.35, z));
  const carColors = ['#e03131', '#1c7ed6', '#f8f9fa', '#2b8a3e', '#fab005', '#495057', '#e8590c', '#7048e8'];
  let n = 0;
  for (let k = -4; k <= 3; k++) {
    for (const z of [-14, 14]) {
      if ((k * 7 + z) % 3 === 0) continue;
      const c = mat(carColors[n++ % carColors.length]);
      const car = new THREE.Group();
      car.add(box(4.2, 1.5, 7.6, c, 0, 0.75, 0), box(3.6, 1.3, 4, c, 0, 2.1, -0.4), box(3.65, 0.8, 3.2, M.window, 0, 2.15, -0.4), box(3.8, 0.3, 4.2, M.snow, 0, 2.9, -0.4));
      car.position.set(k * 8.5 + 4.25, 2.3, z);
      g.add(car);
    }
  }
  g.add(box(6, 3.4, 4, M.plaster, 36, 4, 24), box(7, 0.6, 5, mat('#3b5bdb'), 36, 6, 24));
  const sign = box(0.6, 11, 0.6, M.dark, -40, 7, -27);
  const board = box(5, 5, 0.6, mat('#3b5bdb'), -40, 12, -27);
  g.add(sign, board, box(1, 3.4, 0.7, M.line, -40.9, 12, -26.9), box(2.2, 1.1, 0.7, M.line, -39.8, 13.1, -26.9));
  return g;
}

function restaurant() {
  const g = chalet(24, 17, 9, M.wood, '#b72a2a');
  g.add(box(26, 1, 12, M.woodLight, 0, 2.5, 15)); // terrace
  const umbrellas = ['#e03131', '#f8f9fa', '#e03131'];
  umbrellas.forEach((c, k) => {
    const x = (k - 1) * 8;
    const pole = box(0.3, 4.5, 0.3, M.dark, x, 5, 15);
    const top = new THREE.Mesh(new THREE.ConeGeometry(3.4, 1.6, 8), mat(c));
    top.position.set(x, 7.6, 15);
    g.add(pole, top, box(2.6, 1, 2.6, M.woodLight, x, 3.5, 15));
  });
  g.add(box(2, 6, 2, M.stone, -7, 18, -3), box(2.4, 0.5, 2.4, M.snow, -7, 21.2, -3)); // chimney
  return g;
}

function rental() {
  const g = chalet(17, 13, 8, M.plaster, '#1f5fae');
  const skiColors = ['#e03131', '#1c7ed6', '#fab005', '#2b8a3e', '#7048e8', '#f8f9fa'];
  g.add(box(11, 0.6, 0.6, M.dark, 0, 6, 9.2));
  skiColors.forEach((c, k) => {
    for (const d of [-0.35, 0.35]) {
      const ski = box(0.35, 7, 0.25, mat(c), -4.6 + k * 1.8 + d, 5.2, 9.8);
      ski.rotation.x = -0.18;
      g.add(ski);
    }
  });
  g.add(box(8, 2.2, 0.5, mat('#1f5fae'), 0, 12.6, 6.9));
  return g;
}

export function buildingModel(kind) {
  if (kind === 'parking') return parking();
  if (kind === 'restaurant') return restaurant();
  return rental();
}
