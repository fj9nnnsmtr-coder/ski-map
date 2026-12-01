/** Resort document: features + selection, with undo/redo and local autosave. */
export class Store {
  constructor(key) {
    this.key = key;
    this.features = [];
    this.selected = null;
    this.past = [];
    this.future = [];
    this.listeners = new Set();
    this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(this.key);
      if (raw) this.features = JSON.parse(raw).features || [];
    } catch {
      this.features = [];
    }
  }

  persist() {
    try {
      localStorage.setItem(this.key, JSON.stringify(this.toJSON()));
    } catch {
      /* storage full or unavailable: keep working in memory */
    }
  }

  toJSON() {
    return { version: 1, features: this.features };
  }

  on(fn) {
    this.listeners.add(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this);
  }

  snapshot() {
    this.past.push(JSON.stringify(this.features));
    if (this.past.length > 200) this.past.shift();
    this.future = [];
  }

  /** One undoable change. */
  commit(mutate) {
    this.snapshot();
    mutate(this.features);
    if (this.selected && !this.get(this.selected)) this.selected = null;
    this.persist();
    this.emit();
  }

  /** Continuous change (drag): call snapshot() once before, then live() on each move. */
  live() {
    this.persist();
    this.emit();
  }

  undo() {
    if (!this.past.length) return;
    this.future.push(JSON.stringify(this.features));
    this.features = JSON.parse(this.past.pop());
    if (this.selected && !this.get(this.selected)) this.selected = null;
    this.persist();
    this.emit();
  }

  redo() {
    if (!this.future.length) return;
    this.past.push(JSON.stringify(this.features));
    this.features = JSON.parse(this.future.pop());
    this.persist();
    this.emit();
  }

  get(id) {
    return this.features.find((f) => f.id === id);
  }

  select(id) {
    if (this.selected === id) return;
    this.selected = id;
    this.emit();
  }

  nextName(prefix) {
    const used = new Set(this.features.map((f) => f.name));
    let n = 1;
    while (used.has(`${prefix} ${n}`)) n++;
    return `${prefix} ${n}`;
  }
}

export const newId = () => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
