// One WebGPU batch at a time. Both search trees share the dispatch but
// keep independent ID spaces. The CPU index stays available during startup,
// while a batch is pending, and after device loss.
const STARTUP_TIMEOUT_MS = 10_000;
const READBACK_TIMEOUT_MS = 4_000;
const MAX_REASON_LENGTH = 160;
const MAX_NODES = 1_048_576;
const MAX_QUERIES = 64;
const NODES_PER_TILE = 1024;

// Host ↔ WGSL layout. Keep in sync with Request, Hit and resolve below.
const MAX_TILES = 32;
const NO_HIT = 0xffffffff;
const DISCONNECTED = 2;
const WORD_BYTES = Uint32Array.BYTES_PER_ELEMENT;
const VECTOR_WORDS = 4;
const VECTOR_BYTES = VECTOR_WORDS * WORD_BYTES;
const HIT_BYTES = 2 * WORD_BYTES;

const shader=`
struct Request {
 n:u32,
 tiles:u32,
 split:u32,
 pad:u32,
 points:array<vec4<f32>>,
}
struct Hit { cost:f32, slot:u32, }
@group(0) @binding(0) var<storage,read> nodes:array<vec4<f32>>;
@group(0) @binding(1) var<storage,read> request:Request;
@group(0) @binding(2) var<storage,read_write> partials:array<Hit>;
@group(0) @binding(3) var<storage,read_write> winners:array<u32>;
var<workgroup> hits:array<Hit,128>;

fn choose(a:Hit,b:Hit)->Hit {
 if (b.cost<a.cost || (b.cost==a.cost && b.slot<a.slot)) {return b;}
 return a;
}
fn reduce(v:Hit,lane:u32,width:u32)->Hit {
 hits[lane]=v;
 for(var stride=width/2u;stride>0u;stride=stride/2u){
  workgroupBarrier();
  if(lane<stride){hits[lane]=choose(hits[lane],hits[lane+stride]);}
 }
 workgroupBarrier();
 return hits[0];
}
// Distribute contiguous dense positions across adjacent invocations.
// Coordinates use screen pixels. A positive mathematical heading points up.
@compute @workgroup_size(128)
fn score(@builtin(workgroup_id) group:vec3<u32>,@builtin(local_invocation_index) lane:u32){
 let q=request.points[group.y];
 var best=Hit(1e30,0xffffffffu);
 // Both frontiers share one submission. A query visits its own
 // contiguous range only. IDs are local to the corresponding pool.
 let other=q.w>0.5;
 let begin=select(0u,request.split,other);
 let end=select(request.split,request.n,other);
 for(var i=begin+group.x*128u+lane;i<end;i+=request.tiles*128u){
  let v=nodes[i];
  if(v.w>1.0){continue;}
  let dx=q.x-v.x;
  let dy=v.y-q.y;
  let d2=dx*dx+dy*dy;
  if(d2>best.cost){continue;}
  let projection=q.z*(dx*cos(v.z)+dy*sin(v.z));
  let change=select(0.0,720.0,v.w!=0.0 && v.w!=q.z);
  let cost=d2+78.0*max(0.0,sqrt(d2)-projection)+change;
  best=choose(best,Hit(cost,i));
 }
 let tile=reduce(best,lane,128u);
 if(lane==0u){partials[group.y*request.tiles+group.x]=tile;}
}
// Resolve all tiles on device. Only one u32 per query crosses back.
@compute @workgroup_size(32)
fn resolve(@builtin(workgroup_id) group:vec3<u32>,@builtin(local_invocation_index) lane:u32){
 var best=Hit(1e30,0xffffffffu);
 if(lane<request.tiles){best=partials[group.x*request.tiles+lane];}
 let winner=reduce(best,lane,32u);
 if(lane==0u){winners[group.x]=winner.slot;}
}`;

// Force a winner outside the first tile. Include a disconnected exact match,
// two nearly coincident poses in different gears and a screen Y sign check.
function selfCheckFixture() {
  const n = 2051;
  const pool = {
    n,
    x: new Float32Array(n),
    y: new Float32Array(n),
    vx: new Float32Array(n),
    kind: new Float32Array(n),
    u: new Float32Array(n).fill(-1),
    ids: new Uint32Array(n),
    gen: new Uint32Array(n),
  };

  function set(slot, x, y, heading, gear) {
    pool.x[slot] = x;
    pool.y[slot] = y;
    pool.vx[slot] = heading;
    pool.kind[slot] = gear;
    pool.u[slot] = 0;
    pool.ids[slot] = slot;
    pool.gen[slot] = slot + 1;
  }

  set(0, 150, 100, 0, 1);
  set(1, 155, 100, 0, -1);
  set(2, 154, 100, 0, 1);
  pool.u[2] = -1;
  set(2049, 410, 810, -Math.PI / 2, 1);
  set(2050, 410, 812, Math.PI / 2, 1);
  const points = new Float32Array([
    154, 100, 1, 0,
    154, 100, -1, 0,
    410, 800, 1, 0,
  ]);
  return { pool, points };
}

// A live pool can recycle slots while the GPU is busy. Remember each
// packed slot's original (id, generation) until the result is consumed.
class TreeSnapshot {
  constructor(size) {
    if (size > MAX_NODES) throw Error('WebGPU tree snapshot exceeds its supported size.');
    this.capacity = 2 ** Math.ceil(Math.log2(size));
    this.packed = new Float32Array(this.capacity * VECTOR_WORDS);
    this.ids = new Uint32Array(this.capacity);
    this.generations = new Uint32Array(this.capacity);
  }

  pack(pool, base) {
    const { packed, ids, generations } = this;
    for (let i = 0; i < pool.n; i++) {
      const slot = base + i;
      const offset = slot * VECTOR_WORDS;
      const id = pool.ids[i];
      packed[offset] = pool.x[i];
      packed[offset + 1] = pool.y[i];
      packed[offset + 2] = pool.vx[i];
      packed[offset + 3] = pool.u[i] < 0 ? DISCONNECTED : pool.kind[i];
      ids[slot] = id;
      generations[slot] = pool.gen[id];
    }
  }

  unpack(slots, result, nodeCount, firstTreeSize) {
    for (let query = 0; query < slots.length; query++) {
      const slot = slots[query];
      const wrongTree = (slot >= firstTreeSize) !== (query >= result.split);
      if (slot !== NO_HIT && (slot >= nodeCount || wrongTree)) {
        throw Error('WebGPU returned an invalid tree slot.');
      }
      result.ids[query] = slot === NO_HIT ? NO_HIT : this.ids[slot];
      result.gens[query] = slot === NO_HIT ? 0 : this.generations[slot];
    }
    result.count = slots.length;
  }
}

function bindBuffers(device, pipeline, firstBinding, buffers) {
  return device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: buffers.map((buffer, i) => ({
      binding: firstBinding + i,
      resource: { buffer },
    })),
  });
}

// Own the buffers for a single device. All fixed-size allocations are
// shared by the startup self-check and subsequent planner submissions.
class ParentSearch {
  constructor(device, score, resolve) {
    this.device = device;
    this.score = score;
    this.resolve = resolve;
    this.header = new Uint32Array(VECTOR_WORDS * (1 + MAX_QUERIES));
    this.result = {
      count: 0,
      queries: new Float32Array(this.header.buffer, VECTOR_BYTES),
      ids: new Uint32Array(MAX_QUERIES),
      gens: new Uint32Array(MAX_QUERIES),
    };

    const flags = GPUBufferUsage;
    const buffer = (label, size, usage) => device.createBuffer({ label, size, usage });
    this.request = buffer('RRT query batch', this.header.byteLength, flags.STORAGE | flags.COPY_DST);
    this.partials = buffer('RRT tile winners', MAX_QUERIES * MAX_TILES * HIT_BYTES, flags.STORAGE);
    this.winners = buffer('RRT dense winners', MAX_QUERIES * WORD_BYTES, flags.STORAGE | flags.COPY_SRC);
    this.readback = buffer('RRT readback', MAX_QUERIES * WORD_BYTES, flags.MAP_READ | flags.COPY_DST);
    this.resolveGroup = bindBuffers(device, resolve, 1, [this.request, this.partials, this.winners]);
  }

  get bytes() {
    if (!this.snapshot) return 0;
    // CPU and GPU node vectors plus CPU handles. Requests are mirrored.
    const nodes = this.snapshot.capacity * (2 * VECTOR_BYTES + 2 * WORD_BYTES);
    const results = MAX_QUERIES * (MAX_TILES * HIT_BYTES + 4 * WORD_BYTES);
    return nodes + 2 * this.header.byteLength + results;
  }

  ensureCapacity(size) {
    if (this.snapshot && size <= this.snapshot.capacity) return;
    this.snapshot = new TreeSnapshot(size);
    this.nodes?.destroy();
    this.nodes = this.device.createBuffer({
      label: 'RRT nodes',
      size: this.snapshot.packed.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.scoreGroup = bindBuffers(this.device, this.score, 0, [this.nodes, this.request, this.partials]);
  }

  dispatch(left, points, right) {
    const rightSize = right?.n || 0;
    const size = left.n + rightSize;
    const count = points.length / VECTOR_WORDS;
    const tiles = Math.min(MAX_TILES, Math.ceil(Math.max(left.n, rightSize) / NODES_PER_TILE));
    this.ensureCapacity(size);
    this.snapshot.pack(left, 0);
    if (right) this.snapshot.pack(right, left.n);

    // The request splits the nodes by pool size. The returned result
    // splits the queries evenly between the trees when both are present.
    this.header[0] = size;
    this.header[1] = tiles;
    this.header[2] = left.n;
    this.result.queries.set(points);
    this.result.split = right ? count / 2 : count;
    const { queue } = this.device;
    queue.writeBuffer(this.nodes, 0, this.snapshot.packed.buffer, 0, size * VECTOR_BYTES);
    queue.writeBuffer(this.request, 0, this.header.buffer, 0, (1 + count) * VECTOR_BYTES);

    const bytes = count * WORD_BYTES;
    this.runPass(tiles, count, bytes);
    return this.readResults(size, this.header[2], bytes);
  }

  runPass(tiles, count, bytes) {
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(this.score);
    pass.setBindGroup(0, this.scoreGroup);
    pass.dispatchWorkgroups(tiles, count);
    pass.setPipeline(this.resolve);
    pass.setBindGroup(0, this.resolveGroup);
    pass.dispatchWorkgroups(count);
    pass.end();
    encoder.copyBufferToBuffer(this.winners, 0, this.readback, 0, bytes);
    this.device.queue.submit([encoder.finish()]);
  }

  readResults(size, firstTreeSize, bytes) {
    return this.readback.mapAsync(GPUMapMode.READ, 0, bytes).then(() => {
      if (!this.device) return;
      try {
        const slots = new Uint32Array(this.readback.getMappedRange(0, bytes));
        this.snapshot.unpack(slots, this.result, size, firstTreeSize);
      } finally {
        this.readback.unmap();
      }
    });
  }

  // Destroying the owning device releases all GPU resources. A pending
  // readback must not touch the destroyed buffers if it resolves later.
  invalidate() {
    this.device = null;
    this.snapshot = null;
  }
}

function compilePipelines(device) {
  const module = device.createShaderModule({ label: 'RRT nearest-parent reduction', code: shader });
  const pipeline = entryPoint => device.createComputePipelineAsync({
    label: 'RRT ' + entryPoint,
    layout: 'auto',
    compute: { module, entryPoint },
  });
  return Promise.all([pipeline('score'), pipeline('resolve')]);
}

// Maintain the public lifecycle separately from the device-specific work.
// Only a ready service with no pending or unconsumed batch accepts work.
function create(api = globalThis.navigator?.gpu) {
  let status = 'starting';
  let reason = '';
  let device, search, watchdog, pending, version;
  let batches = 0;
  let inFlight = false;
  let done = false;

  function stop(state, message = '') {
    if (status === 'closed') return;
    status = state;
    reason = String(message?.message || message).slice(0, MAX_REASON_LENGTH);
    clearTimeout(watchdog);
    inFlight = false;
    done = false;

    const previous = device;
    device = null;
    search?.invalidate();
    search = null;
    previous?.destroy();
  }

  function fail(error) {
    if (status === 'ready' || status === 'starting') stop('failed', error);
  }

  function watchDevice(active) {
    active.lost.then(info => {
      if (active === device) stop('lost', info.message || 'WebGPU device lost.');
    });
    active.addEventListener('uncapturederror', event => {
      event.preventDefault();
      if (active === device) fail(event.error);
    });
  }

  async function init() {
    if (!api) return stop('unsupported', 'WebGPU unavailable.');
    watchdog = setTimeout(() => fail('WebGPU startup timed out.'), STARTUP_TIMEOUT_MS);
    const adapter = await api.requestAdapter({ powerPreference: 'high-performance' });
    if (status !== 'starting') return;
    if (!adapter || adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter) {
      return stop('unsupported', 'No hardware WebGPU adapter.');
    }

    const active = await adapter.requestDevice();
    if (status !== 'starting') {
      active.destroy();
      return;
    }
    device = active;
    watchDevice(active);
    const pipelines = await compilePipelines(active);
    if (active !== device) return;

    search = new ParentSearch(active, ...pipelines);
    const { pool, points } = selfCheckFixture();
    await search.dispatch(pool, points);
    if (active !== device) return;
    const { ids, gens } = search.result;
    if (ids[0] !== 0 || ids[1] !== 1 || ids[2] !== 2050 || gens[2] !== 2051) {
      throw Error('WebGPU nearest-parent self-check failed.');
    }
    clearTimeout(watchdog);
    status = 'ready';
  }

  function finishBatch() {
    if (status !== 'ready') return;
    clearTimeout(watchdog);
    inFlight = false;
    done = true;
    batches++;
  }

  const started = init().catch(fail);
  return {
    started,
    get status() { return status; },
    get reason() { return reason; },
    get pending() { return pending; },
    get batches() { return batches; },
    get bytes() { return search?.bytes ?? 0; },
    get canSubmit() { return status === 'ready' && !inFlight && !done; },

    submit(left, points, revision, right) {
      if (!this.canSubmit || !left.n || !points.length ||
          points.length > VECTOR_WORDS * MAX_QUERIES || points.length % VECTOR_WORDS) return false;

      inFlight = true;
      version = revision;
      watchdog = setTimeout(() => fail('WebGPU readback timed out.'), READBACK_TIMEOUT_MS);
      try {
        pending = search.dispatch(left, points, right).then(finishBatch, fail);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },

    // Results borrow reusable buffers until the next submit. The caller
    // revalidates the handles and connectivity against the live trees.
    take(revision) {
      if (!done) return null;
      done = false;
      return revision === version ? search.result : null;
    },

    destroy() { stop('closed'); },
  };
}

export const driveGpu = { create };
