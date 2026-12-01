import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';

/** Renderer, the two cameras (2D top-down / 3D orbit) and picking. */
export class Viewport {
  constructor(el) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'labels';
    el.appendChild(this.labels.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#dfe7ef');

    this.persp = new THREE.PerspectiveCamera(40, 1, 20, 120000);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 10, 80000);
    this.ortho.up.set(0, 0, -1); // north up
    this.view2d = { cx: 0, cz: 0, w: 7000 };

    this.controls = new OrbitControls(this.persp, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minDistance = 250;
    this.controls.maxDistance = 30000;
    this.controls.screenSpacePanning = false;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };

    this.mode = '3d';
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.onFrame = [];
    this._setup2dInput();
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }

  get camera() {
    return this.mode === '2d' ? this.ortho : this.persp;
  }

  resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.update2d();
  }

  update2d() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    const hw = this.view2d.w / 2, hh = (hw * h) / w;
    Object.assign(this.ortho, { left: -hw, right: hw, top: hh, bottom: -hh });
    this.ortho.position.set(this.view2d.cx, 40000, this.view2d.cz);
    this.ortho.lookAt(this.view2d.cx, 0, this.view2d.cz);
    this.ortho.updateProjectionMatrix();
  }

  _setup2dInput() {
    const c = this.renderer.domElement;
    let drag = null;
    c.addEventListener('pointerdown', (e) => {
      if (this.mode !== '2d') return;
      drag = { x: e.clientX, y: e.clientY, cx: this.view2d.cx, cz: this.view2d.cz };
    });
    window.addEventListener('pointermove', (e) => {
      if (!drag || this.mode !== '2d' || this.locked) return;
      const mpp = this.view2d.w / this.el.clientWidth;
      this.view2d.cx = drag.cx - (e.clientX - drag.x) * mpp;
      this.view2d.cz = drag.cz - (e.clientY - drag.y) * mpp;
      this.update2d();
    });
    window.addEventListener('pointerup', () => (drag = null));
    c.addEventListener(
      'wheel',
      (e) => {
        if (this.mode !== '2d') return;
        e.preventDefault();
        const r = c.getBoundingClientRect();
        const mpp = this.view2d.w / r.width;
        const px = e.clientX - r.left - r.width / 2, py = e.clientY - r.top - r.height / 2;
        const wx = this.view2d.cx + px * mpp, wz = this.view2d.cz + py * mpp;
        this.view2d.w = Math.min(16000, Math.max(250, this.view2d.w * Math.exp(e.deltaY * 0.0015)));
        const mpp2 = this.view2d.w / r.width;
        this.view2d.cx = wx - px * mpp2;
        this.view2d.cz = wz - py * mpp2;
        this.update2d();
      },
      { passive: false }
    );
  }

  /** Locks camera movement (used while dragging a point). */
  lock(on) {
    this.locked = on;
    this.controls.enabled = !on && this.mode === '3d';
  }

  setMode(mode) {
    if (mode === this.mode) return;
    if (mode === '2d') {
      const t = this.controls.target;
      this.view2d.cx = t.x;
      this.view2d.cz = t.z;
      const d = this.persp.position.distanceTo(t);
      this.view2d.w = Math.min(16000, Math.max(800, d * 1.1));
      this.update2d();
    } else {
      const off = this.persp.position.clone().sub(this.controls.target);
      this.controls.target.set(this.view2d.cx, this.controls.target.y, this.view2d.cz);
      this.persp.position.copy(this.controls.target).add(off);
    }
    this.mode = mode;
    this.controls.enabled = mode === '3d' && !this.locked;
  }

  setNdc(clientX, clientY) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.raycaster.ray;
  }

  pickObjects(clientX, clientY, objects) {
    this.setNdc(clientX, clientY);
    return this.raycaster.intersectObjects(objects, true);
  }

  render() {
    if (this.mode === '3d') this.controls.update();
    for (const fn of this.onFrame) fn();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
