// All distances in metres. Body +x points forward and +y points left.
// Only the reference frame follows the path. Every other transform is
// derived from that pose and curvature, including in the backward tree.
import {canonicalKey, decodeBuild, defaultAxles, defaultJoint} from './buildSchema.js';
import {compileCycle, cycleBoxes, cycleParts} from './singleTrack.js';
import {fleetSpec} from './fleet.js';
export * from './buildSchema.js';

// Fleet models use fixed metric widths. The width and overhang limits
// below preserve the original dimensions of older saved builds only.
export const ARM = .32;
const ARM_LENGTH = {standard:ARM, long:.52, extra:.75}; // panel edge to pin
const TIRE_RATIO = {slim:.32, standard:.48, wide:.72};
const MAX_WIDTH = .85;     // metres
const MAX_OVERHANG = 1.5; // metres from the path reference, straight ahead or behind
const BAR_RADIUS = .105;
const MAX_BEND = Math.PI / 3;
const {atan, asin, atan2, sin, cos, hypot, sqrt, min, max, abs} = Math;
const clamp = (x, bound) => max(-bound, min(bound, x));

const cache = new Map();
export function construction(kind) {
  if (!kind || kind === 'arrow') return null;
  const key = canonicalKey(kind);
  if (cache.has(key)) return cache.get(key);
  const spec = fleetSpec(key) ?? decodeBuild(key);
  if (!spec) return null;
  const model = compile(spec);
  if (cache.size >= 128) cache.delete(cache.keys().next().value);
  cache.set(key, model);
  return model;
}

// Keep the outer axles fixed when tightening the spacing of the first
// or last pair. The remaining gaps share the unused length equally.
function axlePositions(count, placement, length) {
  const shift = placement === 'leading' ? 1 : placement === 'trailing' ? -1 : 0;
  const center = shift * length * (count === 1 ? .2 : .1);
  const span = placement === 'compact' ? .2 : placement === 'spread' ? .37 : shift ? .26 : .30;
  const end = count === 1 ? 0 : length * span;
  if (count === 1) return {center, end, xs:[center], spacing:Infinity};
  const gap = 2 * end / (count - 1);
  const paired = count >= 3 && (placement === 'bogieRear' || placement === 'bogieFront');
  const spacing = paired ? .55 * gap : gap;
  const xs = [];
  for (let i = 0; i < count; i++) {
    if (paired) {
      const sign = placement === 'bogieRear' ? 1 : -1;
      const j = sign === 1 ? i : count - 1 - i;
      const distance = j === 0 ? 0 : spacing + (j - 1) * (2 * end - spacing) / (count - 2);
      xs.push(center + sign * (distance - end));
    } else {
      xs.push(center + (i - (count - 1) / 2) * gap);
    }
  }
  return {center, end, xs, spacing};
}

// Belts and the unicycle's single tire are fixed to the body. Their
// rectangular contacts fit inside the same panel used by the sweep test.
function fixedLayout(body, length, width) {
  const tracks = body.gear === 'tracks';
  const halfTrack = tracks ? .36 * width : 0;
  const drive = body.axles?.[0]?.drive ?? true;
  const tires = (tracks ? [-halfTrack, halfTrack] : [0]).map(y => ({
    x:0, y, axle:0, mode:'fixed', drive, caster:false, turns:false,
    half:(tracks ? .47 : .405) * length, halfWidth:(tracks ? .11 : .18) * width,
  }));
  return {gear:body.gear, length, halfWidth:width/2, tires, halfTrack, end:0, center:0};
}

// A rigid roller steers the leading drum about its center. On a hinged
// roller each half has one fixed drum. Allow space for the leading
// drum's corners at every steering angle, including maximum curvature.
function drumLayout(body, length, width) {
  const tandem = body.wheels === 2;
  const end = tandem ? length/4 : 0;
  const well = min(.47 * width, .94 * (length/2 - end));
  const tires = [];
  for (let i = body.wheels - 1; i >= 0; i--) {
    const axle = body.axles?.[i];
    const mode = axle?.mode ?? (tandem && i === 0 ? 'steer' : 'fixed');
    const turns = mode !== 'fixed';
    const half = min(.19 * width, .68 * (length/2 - end), .57 * well);
    const halfWidth = turns ? sqrt(well * well - half * half) : .46 * width;
    tires.push({x:i === 0 ? end : -end, y:0, axle:i, mode, drive:axle?.drive ?? true,
      turns, caster:false, half, halfWidth});
  }
  return {gear:'drum', length, halfWidth:width/2, tires, halfTrack:0, end, center:0};
}

// Reserve disjoint circular wheel wells, even for a fully swivelled caster.
// Keep the tricycle's single contact at its original end if its mode changes.
function moduleLayout(body, steering, index) {
  const {gear, wheels, placement, width = 1, tire = 'standard'} = body;
  const length = body.length * width;
  if (gear === 'tracks' || gear === 'unicycle') return fixedLayout(body, length, width);
  if (gear === 'drum') return drumLayout(body, length, width);
  const inline = gear === 'inline';
  const axles = body.axles ?? (inline
    ? [{mode:'steer', drive:false}, {mode:'fixed', drive:true}]
    : defaultAxles(body, steering, index));
  const {center, end, xs, spacing} = axlePositions(axles.length, placement, length);
  const margin = length/2 - abs(center) - end;
  const ratio = TIRE_RATIO[tire];
  const radial = hypot(1, ratio);
  const half = min((inline ? .465 / radial : .14) * width, .42 * spacing, .84 * margin,
    .47 * spacing / radial, .94 * margin / radial);
  const halfTrack = inline ? 0 : (.482 * width - radial * half) * (placement === 'narrow' ? .65 : 1);
  const singleAxle = body.singleAxle ?? (steering === 'front' || steering === 'zero' ? 0 : 1);
  const tires = [];
  for (let i = 0; i < xs.length; i++) {
    // Specifications number axles from the front. Geometry starts at the rear.
    const axle = xs.length - 1 - i;
    const mode = gear === 'mecanum' ? 'fixed' : axles[axle].mode;
    const drive = axles[axle].drive;
    const caster = mode === 'caster';
    const size = caster ? .69 * half : half;
    const offsets = inline || (wheels === 3 && axle === singleAxle) ? [0] : [-halfTrack, halfTrack];
    for (const y of offsets) {
      tires.push({x:xs[i], y, axle, mode, drive, caster, turns:mode !== 'fixed',
        half:size, halfWidth:ratio * size});
    }
  }
  return {gear, length, halfWidth:width/2, tires, halfTrack, end, center};
}

// A housing needs assumed support if its center is not strictly inside
// the contact polygon. This also covers a single axle in a coupled train.
function needsBalance({gear, tires}) {
  if (gear === 'tracks' || gear === 'drum') return false;
  return tires.length < 3 || !tires.some(t => t.x < 0) || !tires.some(t => t.x > 0) ||
    !tires.some(t => t.y < 0) || !tires.some(t => t.y > 0);
}

// Convert lengths before computing any articulation or sweep limits.
// Source specifications stay in the original dimensionless units.
function scaleModule(body, unit) {
  body.length *= unit;
  body.halfWidth *= unit;
  body.center *= unit;
  body.end *= unit;
  body.halfTrack *= unit;
  for (const tire of body.tires) {
    tire.x *= unit;
    tire.y *= unit;
    tire.half *= unit;
    tire.halfWidth *= unit;
  }
}

function pivotOffset(steering, {center, end}) {
  if (['front','middle','zero'].includes(steering)) return end - center;
  if (['rear','zeroRear'].includes(steering)) return -end - center;
  if (steering === 'frontBias') return end/2 - center;
  if (steering === 'rearBias') return -end/2 - center;
  return -center;
}

// The first hitch lever starts at the rear reference. Later levers span
// adjacent pins, including both arms when the couplings differ in length.
function compileJoint(spec, arm, rear, front, previousLevers2, chainCap) {
  const {mode} = spec;
  const a = rear.length/2 + arm, b = front.length/2 + arm;
  const cap = min(chainCap, spec.limit * Math.PI / 180);
  const lever = (rear.joint?.b ?? 0) + a;
  const gain = mode === 'assist' ? .5 : 1;
  const limit = sin(cap) / (a * cos(cap) + b);
  const slopeBound = mode === 'locked' ? 0 : mode === 'hitch' ? lever :
    gain * (a + b) ** 2 / (a + b * cos(cap));
  return {mode, a, b, lever, previousLevers2, cap, gain, limit, halfArm:arm/2, slopeBound};
}

function compile(spec) {
  const {bodies, steering} = spec;
  if (bodies[0].profile) return compileCycle(spec);
  const modules = bodies.map((body, i) => moduleLayout(body, steering, i)).reverse();
  const single = modules.length === 1;
  const joints = modules.slice(1).map((_, i) => spec.joints?.[modules.length - 2 - i] ?? defaultJoint(steering));
  const arms = joints.map(joint => ARM_LENGTH[joint.length]);
  const pivot = single ? pivotOffset(steering, modules[0]) : 0;
  const gaps = arms.reduce((sum, arm) => sum + 2 * arm, 0);
  const span = modules.reduce((sum, body) => sum + body.length, gaps);
  const overhang = single ? span / 2 + abs(pivot) : span - modules[0].length / 2;
  // A trailer or implement may be wider than the lead vehicle. Scale
  // every housing and joint together from the widest straight housing.
  const unit = spec.widthMetres === undefined
    ? min(MAX_WIDTH, MAX_OVERHANG / overhang) * (spec.scale ?? 1)
    : spec.widthMetres / (2 * max(...modules.map(body => body.halfWidth)));
  for (const body of modules) scaleModule(body, unit);
  const length = span * unit, offset = pivot * unit;
  const halfWidth = max(...modules.map(body => body.halfWidth)), barRadius = BAR_RADIUS * unit;
  // Consecutive panels clear one another even at 60 degrees. Limit the
  // total turn to 120 degrees so the chain cannot fold back on itself.
  const chainCap = MAX_BEND * min(1, 2 / (modules.length - 1));
  let distance = abs(offset), flex = 0, turn = 0, reach = 0, bendReach = 0;
  let previousLevers2 = 0;
  for (let i = 0; i < modules.length; i++) {
    const body = modules[i];
    if (i) {
      const joint = compileJoint(joints[i-1], arms[i-1] * unit, modules[i-1], body, previousLevers2, chainCap);
      body.joint = joint;
      previousLevers2 += joint.lever ** 2;
      distance += joint.a + joint.b;
      flex += joint.a * turn;
      turn += joint.slopeBound;
      flex += joint.b * turn;
    }
    // Bound a panel and both of its attached half-links by their furthest
    // corners. Flex and turn bound center and heading changes per unit k.
    body.arm = body.length/2 + max(arms[i-1] ?? 0, arms[i] ?? 0) * unit;
    const radius = max(hypot(body.length/2, body.halfWidth), single ? 0 : hypot(body.arm,barRadius));
    reach = max(reach, distance + radius);
    bendReach = max(bendReach, flex + turn * radius);
  }
  return {...spec, modules, length, offset, reach, bendReach, span:length, unit,
    halfTrack:modules[0].halfTrack, width:2*halfWidth, halfWidth, barRadius,
    // The complete vehicle includes support across hitches. Saved single
    // modules without this metadata still use the contact-polygon test.
    balance:spec.balance ?? modules.some(needsBalance),
    pivot:single && !bodies[0].axles && ['zero','zeroRear','skid'].includes(steering),
    articulated:!single, nose:modules.length-1, boxCount:modules.length*3-2};
}

// The hinge tracks the steady-turn axle tangents; assist transmits half
// its angle. A hitch uses the nominal pin tangent. A lock is rigid.
function bend({mode, a, b, limit, lever, previousLevers2, cap, gain}, k) {
  if (mode === 'locked') return 0;
  if (mode === 'hitch') return clamp(atan(lever * k / sqrt(1 + previousLevers2*k*k)), cap);
  const t = clamp(k, limit);
  return gain * (atan(a * t) + asin(b * t / hypot(1, a * t)));
}

function bendDerivative(joint, k, angle) {
  const {mode, a, b, limit, lever, previousLevers2, cap, gain} = joint;
  if (mode === 'locked') return 0;
  if (mode === 'hitch') {
    if (abs(angle) >= cap) return 0;
    const q = 1 + previousLevers2 * k * k;
    return lever / (sqrt(q) * (q + (lever * k) ** 2));
  }
  if (abs(k) >= limit) return 0;
  const c = cos(angle / gain);
  return gain * (a * c + b) ** 2 / (a + b * c);
}

function setBox(box, x, y, c, s, hx, hy) {
  box.x = x; box.y = y; box.c = c; box.s = s;
  box.hx = hx; box.hy = hy;
}

// Keep this path allocation-free during collision queries. The panel
// order is rear to front, followed by two independently rotating bars per pin.
export function buildBoxes(model, boxes, x, y, h, k) {
  if (model.profile) return cycleBoxes(model, boxes, x, y, h, k);
  let c = cos(h), s = sin(h);
  x += c * model.offset;
  y += s * model.offset;
  const {barRadius} = model;
  let bar = model.modules.length;
  for (let i = 0; i < model.modules.length; i++) {
    const {length, joint, halfWidth} = model.modules[i];
    if (joint) {
      const {halfArm} = joint;
      x += joint.a * c;
      y += joint.a * s;
      setBox(boxes[bar++], x - c * halfArm, y - s * halfArm, c, s, halfArm, barRadius);
      h += bend(joint, k);
      c = cos(h); s = sin(h);
      setBox(boxes[bar++], x + c * halfArm, y + s * halfArm, c, s, halfArm, barRadius);
      x += joint.b * c;
      y += joint.b * s;
    }
    setBox(boxes[i], x, y, c, s, length/2, halfWidth);
  }
  return boxes;
}

// Rolling uses velocity per signed metre. During a stationary rotation
// use angular speed instead, with zero velocity at the drive axle center.
export function buildParts(model, boxes, k, rate, spin = 0) {
  if (model.profile) return cycleParts(model, boxes, k);
  const links = boxes.splice(model.modules.length);
  const wheels = [];
  let yaw = spin || k;
  let vx = spin ? 0 : 1, vy = yaw * model.offset;
  for (const [i, body] of model.modules.entries()) {
    const {x, y, c, s} = boxes[i];
    if (body.joint) {
      const {a, b} = body.joint;
      const prev = boxes[i - 1];
      vx -= a * prev.s * yaw;
      vy += a * prev.c * yaw;
      const phi = bend(body.joint, k);
      yaw += rate * bendDerivative(body.joint, k, phi);
      vx -= b * s * yaw;
      vy += b * c * yaw;
    }
    const forward = vx * c + vy * s;
    const lateral = vy * c - vx * s;
    for (const tire of body.tires) {
      const u = forward - yaw * tire.y;
      const v = lateral + yaw * tire.x;
      // Parallel steering assigns one angle from the axle midpoint, not
      // each contact point. The residual transverse speed is wheel scrub.
      const angle = tire.turns ? atan2(v, tire.mode === 'parallel' ? forward : u) : 0;
      const p = cos(angle), q = sin(angle);
      const wheel = {speed:u*p + v*q, slip:v*p - u*q, caster:tire.caster,
        mode:tire.mode, drive:tire.drive, axle:tire.axle, body:model.nose - i};
      if (body.gear) wheel.gear = body.gear;
      if (body.gear === 'mecanum') {
        // The rollers form an X viewed from above. At the contact patch
        // their 45° axes absorb sideways motion while the hub stays fixed.
        wheel.rollerSlope = Math.sign(tire.x * tire.y);
        wheel.driveSpeed = u - wheel.rollerSlope * v;
        wheel.rollerSpeed = Math.SQRT2 * v;
      }
      setBox(wheel, x + c*tire.x - s*tire.y, y + s*tire.x + c*tire.y,
        c*p - s*q, s*p + c*q, tire.half, tire.halfWidth);
      wheels.push(wheel);
    }
  }
  return {panels:boxes, links, wheels};
}
