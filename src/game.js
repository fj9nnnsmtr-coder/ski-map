import * as THREE from 'three';
import { liftType, carrierGeometries, loopPoint, LIFT_TYPES } from './lifts.js';

/** How much faster than real life things move on the map (toy scale). */
export const MOTION = 3;
export const LIFT_MOTION = 6;

const frameMat = new THREE.MeshLambertMaterial({ color: '#3a4250', flatShading: true });

/** Runtime state of the resort: moving lift carriers (and skiers, see sim.js). */
export class Game {
  constructor(world, layer) {
    this.group = new THREE.Group();
    this.group.name = 'game';
    world.add(this.group);
    this.layer = layer;
    this.lifts = new Map();
    this.timeScale = 1;
    this.onBoard = null;   // (lift, carrier) => void
    this.onUnload = null;  // (lift, carrier) => void
  }

  sync(features) {
    const seen = new Set();
    for (const f of features) {
      if (f.type !== 'lift') continue;
      const layout = this.layer.layout(f);
      if (!layout) continue;
      const key = JSON.stringify(f.points) + f.liftType;
      let L = this.lifts.get(f.id);
      if (!L || L.key !== key) {
        const old = L;
        if (old) this.disposeLift(old);
        L = this.makeLift(f, layout, key, old);
        this.lifts.set(f.id, L);
      }
      L.f = f;
      seen.add(f.id);
    }
    for (const [id, L] of this.lifts) if (!seen.has(id)) { this.disposeLift(L); this.lifts.delete(id); }
  }

  makeLift(f, layout, key, old) {
    const type = liftType(f);
    const kind = f.liftType in LIFT_TYPES ? f.liftType : 'chair';
    const geos = carrierGeometries(kind, type);
    const n = Math.max(2, Math.floor(layout.loop.len / type.gap));
    const frame = new THREE.InstancedMesh(geos.frame, frameMat, n);
    const body = new THREE.InstancedMesh(geos.body, new THREE.MeshLambertMaterial({ color: type.color, flatShading: true }), n);
    frame.frustumCulled = body.frustumCulled = false;
    this.group.add(frame, body);
    const L = {
      id: f.id, f, key, layout, type, kind, n,
      gap: layout.loop.len / n,
      offset: old ? (old.offset / old.layout.loop.len) * layout.loop.len : Math.random() * layout.loop.len,
      carriers: Array.from({ length: n }, (_, i) => ({ i, riders: old?.carriers[i]?.riders || [], pos: new THREE.Vector3(), heading: 0, up: true })),
      queue: old ? old.queue : [],
      frame, body,
      boardAt: 3,
      unloadAt: layout.upLen - 3,
      rides: old ? old.rides : 0,
    };
    this.place(L);
    return L;
  }

  disposeLift(L) {
    this.group.remove(L.frame, L.body);
    L.frame.geometry.dispose();
    L.body.geometry.dispose();
    L.body.material.dispose();
  }

  /** Positions carriers along the loop and fires board/unload events when they pass the stations. */
  update(dt) {
    for (const L of this.lifts.values()) {
      const len = L.layout.loop.len;
      const prev = L.offset;
      const step = L.type.speed * LIFT_MOTION * dt * this.timeScale;
      L.offset = (L.offset + step) % len;
      for (const c of L.carriers) {
        const s0 = (prev + c.i * L.gap) % len;
        const s1 = s0 + step;
        if (crossed(s0, s1, L.boardAt, len)) this.onBoard?.(L, c);
        if (crossed(s0, s1, L.unloadAt, len)) this.onUnload?.(L, c);
      }
      this.place(L);
    }
  }

  place(L) {
    const len = L.layout.loop.len;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    for (const c of L.carriers) {
      const r = loopPoint(L.layout, (L.offset + c.i * L.gap) % len, c.pos);
      c.heading = r.heading;
      c.up = r.up;
      q.setFromAxisAngle(up, r.heading);
      m.compose(c.pos, q, one);
      L.frame.setMatrixAt(c.i, m);
      L.body.setMatrixAt(c.i, m);
    }
    L.frame.instanceMatrix.needsUpdate = true;
    L.body.instanceMatrix.needsUpdate = true;
  }
}

function crossed(s0, s1, mark, len) {
  if (s1 < len) return s0 < mark && s1 >= mark;
  return s0 < mark || s1 - len >= mark;
}
