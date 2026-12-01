import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { colored } from './terrainMesh.js';
import { MOTION } from './game.js';
import { BUILDINGS } from './buildings.js';
import { DIFF_ORDER } from './pistes.js';

// ---- tuning ----
const CLOCK = 0.3;                       // game minutes per simulated second
export const DAY_START = 8.5 * 60;       // 08:30
const LAST_ARRIVAL = 11.5 * 60;          // 11:30
const CLOSING = 16.5 * 60;               // lifts close, skiers head home
const DAY_END = 17.25 * 60;              // everyone gone
const REACH = 200;                       // metres a skier will walk/skate to a lift or piste
const WALK = 3.2 * MOTION;
const SKI_SPEED = [7, 11, 15].map((v) => v * MOTION);
export const LEVELS = ['Beginner', 'Intermediate', 'Expert'];
// how much each level likes each difficulty (green, blue, red, black)
const PREF = [
  [1, 0.35, 0.03, 0],
  [0.45, 1, 0.65, 0.08],
  [0.12, 0.5, 1, 0.9],
];
const JACKETS = ['#e03131', '#1c7ed6', '#f59f00', '#2b8a3e', '#ae3ec9', '#f76707', '#0ca678', '#f1f3f5', '#212529', '#fcc419', '#d6336c'];
const SCALE = 4.2; // toy scale so skiers are visible on an 11 km map
const MAX = 480;

const rand = (a, b) => a + Math.random() * (b - a);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function weighted(options) {
  const total = options.reduce((s, o) => s + o.w, 0);
  if (total <= 0) return null;
  let r = Math.random() * total;
  for (const o of options) if ((r -= o.w) <= 0) return o;
  return options[options.length - 1];
}

function skierGeometries() {
  const body = mergeGeometries([
    new THREE.BoxGeometry(0.62, 0.72, 0.4).translate(0, 1.22, 0),
    new THREE.BoxGeometry(0.4, 0.18, 0.42).translate(0, 1.9, 0),
    new THREE.BoxGeometry(0.16, 0.62, 0.16).translate(-0.41, 1.2, 0.06),
    new THREE.BoxGeometry(0.16, 0.62, 0.16).translate(0.41, 1.2, 0.06),
  ]);
  const rest = mergeGeometries([
    colored(new THREE.BoxGeometry(0.22, 0.86, 0.26).translate(-0.15, 0.46, 0), '#2b2f3a'),
    colored(new THREE.BoxGeometry(0.22, 0.86, 0.26).translate(0.15, 0.46, 0), '#2b2f3a'),
    colored(new THREE.BoxGeometry(0.34, 0.32, 0.34).translate(0, 1.7, 0), '#f1c9a5'),
    colored(new THREE.BoxGeometry(0.13, 0.06, 1.9).translate(-0.15, 0.03, 0.2), '#3d4450'),
    colored(new THREE.BoxGeometry(0.13, 0.06, 1.9).translate(0.15, 0.03, 0.2), '#3d4450'),
  ]);
  return { body, rest };
}

const newDayStats = () => ({ arrivals: 0, departed: 0, satSum: 0, rides: 0, runs: 0, lostNoRental: 0, lostNoParking: 0, gaveUp: 0, meals: 0, rentals: 0 });

/**
 * Skier simulation. Skiers arrive at a parking, rent gear if they have none, queue for lifts,
 * ride them, ski pistes that suit their level, eat when hungry and go home in the afternoon.
 */
export class Sim {
  constructor(game, layer, hf, base, world) {
    this.game = game;
    this.layer = layer;
    this.hf = hf;
    this.base = base;
    this.world = world;
    this.skiers = [];
    this.minutes = DAY_START;
    this.day = 1;
    this.speed = 1;
    this.today = newDayStats();
    this.history = [];
    this.spawnAcc = 0;
    this.pistes = [];
    this.buildings = [];
    this.onDayEnd = null;

    const g = skierGeometries();
    this.bodyMesh = new THREE.InstancedMesh(g.body, new THREE.MeshLambertMaterial({ flatShading: true }), MAX);
    this.restMesh = new THREE.InstancedMesh(g.rest, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), MAX);
    for (const m of [this.bodyMesh, this.restMesh]) { m.frustumCulled = false; m.count = 0; world.add(m); }
    this.bodyMesh.setColorAt(0, new THREE.Color());

    game.onBoard = (L, c) => this.board(L, c);
    game.onUnload = (L, c) => this.unload(L, c);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._c = new THREE.Color();
    this._up = new THREE.Vector3(0, 1, 0);
  }

  ground(x, z) {
    return this.hf.heightAt(x, z) - this.base;
  }

  /** Rebuild the network after the resort was edited. */
  sync(features) {
    this.pistes = [];
    this.buildings = [];
    for (const f of features) {
      if (f.type === 'piste' && f.points.length > 1) {
        const { path, prof } = this.layer.path(f);
        if (!prof) continue;
        this.pistes.push({ id: f.id, f, path, d: prof.d, len: prof.horizontal, start: path[0], end: path[path.length - 1], diff: Math.max(0, DIFF_ORDER.indexOf(f.difficulty)), width: f.width || 40 });
      } else if (f.type === 'building') {
        const pos = this.layer.xz(f)[0];
        this.buildings.push({ id: f.id, f, kind: f.kind, pos, inside: 0 });
      }
    }
    for (const b of this.buildings) b.inside = this.skiers.filter((s) => s.state === 'shop' && s.bid === b.id).length;
    // skiers attached to things that no longer exist start over where they are
    for (const s of this.skiers) {
      if (s.state === 'ski' && !this.pistes.find((p) => p.id === s.pid)) this.idle(s);
      if ((s.state === 'queue' || s.state === 'ride') && !this.game.lifts.has(s.lid)) this.idle(s);
      if (s.state === 'shop' && !this.buildings.find((b) => b.id === s.bid)) this.idle(s);
      if (s.state === 'ride') {
        const L = this.game.lifts.get(s.lid);
        if (!L.carriers[s.ci]?.riders.includes(s)) this.idle(s, L.layout.b);
      }
    }
  }

  get lifts() {
    return [...this.game.lifts.values()];
  }
  get parkings() {
    return this.buildings.filter((b) => b.kind === 'parking');
  }

  /** How many skiers want to come today. */
  dailyTarget() {
    const lifts = this.game.lifts.size;
    if (!lifts || !this.pistes.length) return 0;
    const capacity = this.parkings.length * BUILDINGS.parking.capacity;
    const last = this.history[this.history.length - 1];
    const mood = last ? 0.6 + (0.8 * last.sat) / 100 : 1;
    return Math.min(capacity, Math.round((25 + 35 * lifts + 12 * this.pistes.length) * mood), MAX - 20);
  }

  setSpeed(v) {
    this.speed = v;
    this.game.timeScale = v;
  }

  update(dt) {
    const sdt = dt * this.speed;
    if (sdt > 0) {
      this.minutes += sdt * CLOCK;
      this.spawn(sdt);
      for (const s of this.skiers) this.step(s, sdt);
      if (this.skiers.some((s) => s.state === 'gone')) this.skiers = this.skiers.filter((s) => s.state !== 'gone');
      if (this.minutes >= DAY_END) this.endDay();
    }
    this.render();
  }

  spawn(sdt) {
    if (this.minutes > LAST_ARRIVAL || !this.parkings.length) return;
    const target = this.dailyTarget();
    this.spawnAcc += (target / ((LAST_ARRIVAL - DAY_START) / CLOCK)) * sdt;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      if (this.today.arrivals >= target || this.skiers.length >= MAX) break;
      this.spawnOne();
    }
  }

  spawnOne() {
    const P = pick(this.parkings);
    const level = Math.random() < 0.35 ? 0 : Math.random() < 0.7 ? 1 : 2;
    const s = {
      id: (this.nextId = (this.nextId || 0) + 1),
      level,
      color: new THREE.Color(pick(JACKETS)),
      hasGear: Math.random() > (level === 0 ? 0.7 : 0.3),
      hunger: rand(0, 0.3),
      energy: 1,
      sat: 70,
      x: P.pos[0] + rand(-28, 28),
      z: P.pos[1] + rand(-20, 20),
      heading: 0,
      state: 'idle',
      leaveAt: CLOSING - rand(0, 150),
      lastPiste: null,
      fails: 0,
    };
    this.today.arrivals++;
    this.skiers.push(s);
    this.decide(s);
  }

  // ---------- decisions ----------
  idle(s, at) {
    if (at) { s.x = at[0]; s.z = at[1]; }
    s.state = 'idle';
  }

  leave(s, reason) {
    s.state = 'gone';
    this.today.departed++;
    this.today.satSum += s.sat;
    if (reason === 'norental') this.today.lostNoRental++;
    if (reason === 'stuck') this.today.gaveUp++;
  }

  nearest(list, pos, key = (b) => b.pos) {
    let best = null, bd = Infinity;
    for (const b of list) {
      const d = dist(key(b), pos);
      if (d < bd) { bd = d; best = b; }
    }
    return best ? { item: best, d: bd } : null;
  }

  decide(s) {
    const here = [s.x, s.z];
    if (this.minutes >= s.leaveAt || s.energy <= 0.08 || s.sat < 12) s.leaving = true;

    if (s.leaving) {
      const P = this.nearest(this.parkings, here);
      if (P && P.d <= REACH * 1.5) return this.walkTo(s, P.item.pos, () => this.leave(s, 'home'));
    }
    if (!s.hasGear) {
      const R = this.nearest(this.buildings.filter((b) => b.kind === 'rental'), here);
      if (!R || R.d > REACH * 2) return this.leave(s, 'norental');
      return this.walkTo(s, R.item.pos, () => this.enter(s, R.item, 12));
    }
    if (s.hunger > 0.6 && !s.leaving) {
      const R = this.nearest(this.buildings.filter((b) => b.kind === 'restaurant' && b.inside < BUILDINGS.restaurant.seats), here);
      if (R && R.d <= REACH * 1.2) return this.walkTo(s, R.item.pos, () => this.enter(s, R.item, rand(20, 35)));
    }

    const options = [];
    const closing = this.minutes >= CLOSING;
    const home = s.leaving ? this.nearest(this.parkings, here)?.item.pos : null;
    if (!closing) {
      for (const L of this.lifts) {
        const d = dist(here, L.layout.a);
        if (d > REACH) continue;
        let w;
        if (home) w = 1 / (1 + dist(L.layout.b, home) / 300);
        else {
          const runs = this.pistes.filter((p) => dist(p.start, L.layout.b) <= REACH);
          const fun = runs.reduce((m, p) => Math.max(m, PREF[s.level][p.diff]), 0);
          w = (0.05 + fun) / (1 + L.queue.length / (L.type.seats * 6));
        }
        options.push({ w: w / (1 + d / 150), act: () => this.walkTo(s, this.queueSpot(L, L.queue.length), () => this.joinQueue(s, L)) });
      }
    }
    for (const p of this.pistes) {
      const d = dist(here, p.start);
      if (d > REACH) continue;
      let w;
      if (home) w = 1 / (1 + dist(p.end, home) / 300);
      else w = PREF[s.level][p.diff] * (p.id === s.lastPiste ? 0.6 : 1);
      if (w > 0) options.push({ w: w / (1 + d / 150), act: () => this.walkTo(s, p.start, () => this.startRun(s, p)) });
    }
    const choice = weighted(options);
    if (choice) { s.fails = 0; return choice.act(); }

    // nothing within reach: try to make our way to the closest lift or piste start
    s.fails++;
    if (s.fails > 2 || closing) return this.leave(s, s.leaving ? 'home' : 'stuck');
    const targets = [...this.lifts.map((L) => L.layout.a), ...this.pistes.map((p) => p.start)];
    const T = this.nearest(targets, here, (t) => t);
    if (T && T.d < 1500) return this.walkTo(s, T.item, () => this.decide(s));
    this.leave(s, 'stuck');
  }

  walkTo(s, dest, then) {
    s.state = 'walk';
    s.dest = dest;
    s.then = then;
    if (dist([s.x, s.z], dest) < 4) { s.state = 'busy'; then(); }
  }

  enter(s, b, minutes) {
    s.state = 'shop';
    s.bid = b.id;
    s.timer = minutes;
    b.inside++;
  }

  exitShop(s, b) {
    if (b) {
      b.inside = Math.max(0, b.inside - 1);
      if (b.kind === 'rental') { s.hasGear = true; this.today.rentals++; }
      if (b.kind === 'restaurant') { s.hunger = 0; s.energy = Math.min(1, s.energy + 0.25); s.sat = Math.min(100, s.sat + 5); this.today.meals++; }
      const a = rand(0, Math.PI * 2);
      s.x = b.pos[0] + Math.cos(a) * 20;
      s.z = b.pos[1] + Math.sin(a) * 20;
    }
    this.idle(s);
  }

  // ---------- lifts ----------
  queueSpot(L, k) {
    const { a, dir, perp } = L.layout;
    const row = L.type.seats === 1 ? k : Math.floor(k / 4);
    const col = L.type.seats === 1 ? 0 : (k % 4) - 1.5;
    const back = 20 + row * 3.4;
    return [a[0] - dir[0] * back + perp[0] * (col * 2.4 + L.type.sep / 2), a[1] - dir[1] * back + perp[1] * (col * 2.4 + L.type.sep / 2)];
  }

  joinQueue(s, L) {
    if (!this.game.lifts.has(L.id) || this.minutes >= CLOSING) return this.idle(s);
    s.state = 'queue';
    s.lid = L.id;
    s.wait = 0;
    L.queue.push(s);
  }

  board(L, c) {
    if (c.riders.length || !L.queue.length) return;
    let seat = 0;
    while (seat < L.type.seats && L.queue.length) {
      const s = L.queue.shift();
      if (s.state !== 'queue') continue;
      s.state = 'ride';
      s.ci = c.i;
      s.seat = seat++;
      c.riders.push(s);
    }
    L.rides += c.riders.length;
    this.today.rides += c.riders.length;
  }

  unload(L, c) {
    const { b, dir, perp } = L.layout;
    for (const s of c.riders) {
      if (s.state !== 'ride') continue;
      const side = (s.seat - (L.type.seats - 1) / 2) * 3;
      this.idle(s, [b[0] + dir[0] * 24 + perp[0] * side, b[1] + dir[1] * 24 + perp[1] * side]);
    }
    c.riders = [];
  }

  // ---------- skiing ----------
  startRun(s, p) {
    if (!this.pistes.includes(p)) return this.idle(s);
    s.state = 'ski';
    s.pid = p.id;
    s.pd = 0;
    s.pi = 0;
    s.lane = rand(-0.28, 0.28) * p.width;
    s.v = SKI_SPEED[s.level] * (0.8 + 0.08 * p.diff) * rand(0.9, 1.1);
    s.carve = rand(22, 34) + s.level * 10;
  }

  finishRun(s, p) {
    const pref = PREF[s.level][p.diff];
    s.sat = Math.max(0, Math.min(100, s.sat + (pref >= 0.6 ? 4 : pref >= 0.3 ? 1 : pref >= 0.05 ? -6 : -14)));
    s.energy -= 0.04 + 0.02 * p.diff;
    s.lastPiste = p.id;
    this.today.runs++;
    this.idle(s, p.end);
  }

  // ---------- per-frame ----------
  step(s, sdt) {
    const gdt = sdt * CLOCK;
    s.hunger += gdt / 230;
    s.energy -= gdt / 900;
    if (s.hunger > 0.9) s.sat -= gdt * 0.25;
    if (this.minutes >= CLOSING && s.state !== 'ride' && s.state !== 'shop') s.leaving = true;

    switch (s.state) {
      case 'idle':
        this.decide(s);
        break;
      case 'walk': {
        if (this.move(s, s.dest, WALK * sdt)) { s.state = 'busy'; s.then(); }
        break;
      }
      case 'queue': {
        const L = this.game.lifts.get(s.lid);
        if (!L) { this.idle(s); break; }
        s.wait += gdt;
        if (s.wait > 8) s.sat -= gdt * 0.45;
        if (this.minutes >= CLOSING) { L.queue.splice(L.queue.indexOf(s), 1); this.idle(s); break; }
        this.move(s, this.queueSpot(L, L.queue.indexOf(s)), WALK * sdt);
        s.heading = L.layout.angle;
        break;
      }
      case 'shop': {
        s.timer -= gdt;
        if (s.timer <= 0) this.exitShop(s, this.buildings.find((b) => b.id === s.bid));
        break;
      }
      case 'ski': {
        const p = this.pistes.find((q) => q.id === s.pid);
        if (!p) { this.idle(s); break; }
        s.pd += s.v * sdt;
        if (s.pd >= p.len) { this.finishRun(s, p); break; }
        while (s.pi < p.d.length - 2 && p.d[s.pi + 1] < s.pd) s.pi++;
        const k = s.pi, a = p.path[k], b = p.path[k + 1];
        const seg = p.d[k + 1] - p.d[k] || 1, t = (s.pd - p.d[k]) / seg;
        const tx = (b[0] - a[0]) / seg, tz = (b[1] - a[1]) / seg;
        const off = s.lane + Math.sin(s.pd / s.carve) * p.width * 0.16;
        s.x = a[0] + (b[0] - a[0]) * t - tz * off;
        s.z = a[1] + (b[1] - a[1]) * t + tx * off;
        s.heading = Math.atan2(tx, tz) + Math.cos(s.pd / s.carve) * 0.35;
        break;
      }
    }
  }

  /** Moves a skier toward a point; returns true on arrival. */
  move(s, dest, step) {
    const dx = dest[0] - s.x, dz = dest[1] - s.z;
    const d = Math.hypot(dx, dz);
    if (d <= step || d < 0.5) { s.x = dest[0]; s.z = dest[1]; return true; }
    s.x += (dx / d) * step;
    s.z += (dz / d) * step;
    s.heading = Math.atan2(dx, dz);
    return false;
  }

  endDay() {
    for (const s of this.skiers) if (s.state !== 'gone') this.leave(s, 'home');
    this.skiers = [];
    for (const L of this.lifts) { L.queue.length = 0; for (const c of L.carriers) c.riders = []; }
    for (const b of this.buildings) b.inside = 0;
    const t = this.today;
    const summary = { day: this.day, visitors: t.arrivals, sat: t.departed ? Math.round(t.satSum / t.departed) : 0, rides: t.rides, runs: t.runs, lostNoRental: t.lostNoRental, gaveUp: t.gaveUp };
    this.history.push(summary);
    this.day++;
    this.minutes = DAY_START;
    this.today = newDayStats();
    this.spawnAcc = 0;
    this.onDayEnd?.(summary);
  }

  // ---------- read-outs ----------
  stats() {
    const on = this.skiers.length;
    const queued = this.skiers.filter((s) => s.state === 'queue').length;
    const satNow = on ? this.skiers.reduce((a, s) => a + s.sat, 0) / on : null;
    const t = this.today;
    const n = on + t.departed;
    const sat = n ? (this.skiers.reduce((a, s) => a + s.sat, 0) + t.satSum) / n : null;
    return { on, queued, sat: satNow ?? sat, today: t.arrivals, target: this.dailyTarget(), t };
  }

  live(fid) {
    const L = this.game.lifts.get(fid);
    if (L) return { queue: L.queue.length };
    const b = this.buildings.find((x) => x.id === fid);
    return b ? { inside: b.inside } : {};
  }

  clock() {
    const m = Math.floor(this.minutes);
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }

  alerts() {
    const out = [];
    const t = this.today;
    if (!this.parkings.length) out.push('Build a parking: skiers arrive there.');
    else if (!this.game.lifts.size) out.push('Build a lift near the parking.');
    else if (!this.pistes.length) out.push('Draw a piste from the top of a lift.');
    if (t.lostNoRental) out.push(`${t.lostNoRental} skiers left without equipment. Build a ski rental near the parking.`);
    if (t.gaveUp > 2) out.push(`${t.gaveUp} skiers got stuck. Make sure piste ends are within ${REACH} m of a lift or another piste.`);
    const hungry = this.skiers.filter((s) => s.hunger > 0.85).length;
    if (hungry > 5) out.push(`${hungry} skiers are hungry. Put a restaurant near a lift or piste end.`);
    for (const L of this.lifts) if (L.queue.length > 30) out.push(`Long queue at ${L.f.name} (${L.queue.length}).`);
    return out.slice(0, 3);
  }

  // ---------- drawing ----------
  render() {
    const m = this._m, q = this._q, p = this._p, sc = this._s;
    const ex = this.world.scale.y;
    let n = 0;
    for (const s of this.skiers) {
      if (n >= MAX) break;
      let k = SCALE, heading = s.heading, x = s.x, z = s.z, y;
      if (s.state === 'shop' || s.state === 'gone') continue;
      if (s.state === 'ride') {
        const L = this.game.lifts.get(s.lid);
        const c = L?.carriers[s.ci];
        if (!c) continue;
        if (L.kind === 'gondola') continue; // inside the cabin
        heading = c.heading;
        if (L.kind === 'button') {
          x = c.pos.x; z = c.pos.z; y = this.ground(x, z);
        } else {
          const side = (s.seat - 1.5) * 1.35;
          x = c.pos.x + Math.cos(heading) * side;
          z = c.pos.z - Math.sin(heading) * side;
          k = 2;
          y = c.pos.y - 3.65 - (0.95 * k) / ex;
        }
      }
      if (y === undefined) y = this.ground(x, z) + (s.state === 'ski' ? 1.7 : 0.3);
      q.setFromAxisAngle(this._up, heading);
      m.compose(p.set(x, y, z), q, sc.set(k, k / ex, k));
      this.bodyMesh.setMatrixAt(n, m);
      this.restMesh.setMatrixAt(n, m);
      this.bodyMesh.setColorAt(n, s.color);
      n++;
    }
    this.bodyMesh.count = this.restMesh.count = n;
    this.bodyMesh.instanceMatrix.needsUpdate = this.restMesh.instanceMatrix.needsUpdate = true;
    if (this.bodyMesh.instanceColor) this.bodyMesh.instanceColor.needsUpdate = true;
  }
}
