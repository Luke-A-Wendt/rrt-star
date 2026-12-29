// Stable identifiers for tree nodes backed by dense arrays. A slot may move on erase.

// Each handle is (id, generation). A recycled ID rejects old handles until its 32-bit generation wraps.

// Parallel typed arrays keep the live prefix contiguous across every attribute.
export class MagicPool {
  constructor(capacity) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw RangeError('Pool size');
    this.capacity = capacity;
    this.n = 0;
    this.created = 0;
    this.removed = 0;
    this.reused = 0;
    this.slots = new Int32Array(capacity).fill(-1);
    this.ids = new Uint32Array(capacity);
    this.gen = new Uint32Array(capacity).fill(1);
    for (let i = 0; i < capacity; i++) {
      this.ids[i] = i;
    }
    this.values = ['x', 'y', 'vx', 'vy', 'kind', 'life', 'u', 'v'].map(key => this[key] = new Float32Array(capacity));
  }
  // O(capacity) geometric growth. Preserve both the live prefix and the
  // reusable suffix, including all generations. Publish only after allocation.
  reserve(capacity) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw RangeError('Pool size');
    if (capacity <= this.capacity) return;
    const next = new MagicPool(capacity);
    next.slots.set(this.slots);
    next.ids.set(this.ids);
    next.gen.set(this.gen);
    const attributes = Object.keys(this).filter(k => this.values.includes(this[k]));
    if (attributes.length !== this.values.length) throw Error('Unnamed attribute');
    next.values = this.values.map(old => {
      const key = attributes.find(k => this[k] === old);
      const a = next[key] || new old.constructor(capacity);
      a.set(old);
      next[key] = a;
      return a;
    });
    for (const key of ['capacity', 'slots', 'ids', 'gen', 'values', ...attributes]) {
      this[key] = next[key];
    }
  }

  add(x = 0, y = 0, vx = 0, vy = 0, kind = 0, life = 0, u = 0, v = 0) {
    if (this.n === this.capacity) return -1;
    const slot = this.n++;
    const id = this.ids[slot];
    this.slots[id] = slot;
    this.x[slot] = x;
    this.y[slot] = y;
    this.vx[slot] = vx;
    this.vy[slot] = vy;
    this.kind[slot] = kind;
    this.life[slot] = life;
    this.u[slot] = u;
    this.v[slot] = v;
    this.created++;
    if (this.gen[id] > 1) this.reused++;
    return slot;
  }

  find(id, generation) {
    if (!Number.isInteger(id) || id < 0 || id >= this.capacity) return -1;
    if (generation !== undefined && this.gen[id] !== generation) return -1;
    return this.slots[id];
  }

  erase(slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= this.n) return -1;
    const id = this.ids[slot];
    const last = --this.n;
    if (slot !== last) {
      const moved = this.ids[last];
      for (let i = 0; i < this.values.length; i++) {
        const a = this.values[i];
        a[slot] = a[last];
      }
      this.ids[slot] = moved;
      this.slots[moved] = slot;
      this.ids[last] = id;
    }
    this.slots[id] = -1;
    this.gen[id]++;
    this.removed++;
    return id;
  }

  get bytes() {
    return this.ids.byteLength + this.slots.byteLength + this.gen.byteLength + this.values.reduce((bytes, a) => bytes + a.byteLength, 0);
  }

  check() {
    if (this.created - this.removed !== this.n) throw Error('Population imbalance');
    const seen = new Uint8Array(this.capacity);
    for (let slot = 0; slot < this.capacity; slot++) {
      const id = this.ids[slot];
      if (id >= this.capacity || seen[id]++ || this.slots[id] !== (slot < this.n ? slot : -1)) throw Error('ID map mismatch at ' + slot);
      if (slot < this.n) for (const a of this.values) {
        if (!Number.isFinite(a[slot])) throw Error('Nonfinite value at ' + slot);
      }
    }
    return true;
  }
}
