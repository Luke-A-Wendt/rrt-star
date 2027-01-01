// Decode older vehicle keys for both search trees. The dropdown uses fleet.js.
// Multiple bodies couple in line, listed front to rear.
export const BODY_LIMIT = 5;
export const SHAPES = Object.freeze({
  .75:'Wide', 1:'Square', 1.5:'Short', 2:'Rectangle', 2.5:'Medium',
  3:'Extended', 4:'Long', 5:'Extra long', 6:'Slender',
});
export const WIDTHS = Object.freeze({.6:'60%', .8:'80%', 1:'100%'});
export const TIRES = Object.freeze({slim:'Slim', standard:'Standard', wide:'Wide'});
export const AXLE_MODES = Object.freeze({
  steer:'Individual', parallel:'Parallel', fixed:'Fixed', caster:'Caster',
});
export const JOINT_MODES = Object.freeze({
  hinge:'Driven hinge', hitch:'Hitch', locked:'Locked', assist:'Half-angle',
});
export const JOINT_LENGTHS = Object.freeze({standard:'Standard', long:'Long', extra:'Extra long'});
export const JOINT_LIMITS = Object.freeze([20, 40, 60]);
export const MOTOR_LIMITS = Object.freeze([.25, .5, 1, 2, 4, 8, 16]);
// Legacy cycles store their wheelbase and silhouette in a single profile key.
export const INLINE_PROFILE = 'bicycle';
const isCycle = profile => profile === INLINE_PROFILE || profile === 'motorcycle' || profile === 'scooter';
export const WHEELBASES = Object.freeze({compact:'Compact', standard:'Standard', spread:'Long'});
export const PLACEMENTS = Object.freeze({
  standard:'Standard', compact:'Compact', spread:'Spread', narrow:'Narrow',
  leading:'Forward', trailing:'Aft', bogieFront:'Front pair', bogieRear:'Rear pair',
});
export const STEERING = Object.freeze({
  front:'Front', rear:'Rear', both:'Both ends', middle:'Middle', all:'All axles',
  frontBias:'Front bias', rearBias:'Rear bias', skid:'Skid steer',
  zero:'Zero turn', zeroRear:'Zero turn · rear casters',
  hinge:'Driven hinge', hitch:'Hitch',
});

// Compatibility with previously saved drives. No geometry lives here.
export const SAVED_BUILDS = Object.freeze({
  car:'build:front:24', rearSteer:'build:rear:24', fourWheel:'build:both:24',
  bus:'build:both:46', loader:'build:hinge:12-12',
  semi:'build:hitch:14-44', double:'build:hitch:14-44-44',
});
export function canonicalKey(kind) {
  return Object.hasOwn(SAVED_BUILDS, kind) ? SAVED_BUILDS[kind] : kind;
}

export const wheelCounts = count => count === 1 ? [2,3,4,6,8,10,12] : [2,4,6,8,10,12];
export function placements(wheels) {
  if (wheels === 2) return ['standard','narrow','leading','trailing'];
  if (wheels < 6) return ['standard','compact','spread','narrow','leading','trailing'];
  return Object.keys(PLACEMENTS);
}

export function steeringModes(bodies) {
  if (bodies[0]?.profile === INLINE_PROFILE) return ['front','rear','both'];
  if (bodies[0]?.profile) return ['front'];
  if (bodies.length > 1) return ['hinge','hitch'];
  const count = bodies[0]?.wheels;
  if (count === 2) return ['skid'];
  if (count === 3) return ['front','rear','zero','zeroRear'];
  if (![4,6,8,10,12].includes(count)) return [];
  const modes = ['front','rear','both','skid'];
  if (count === 4) modes.push('zero','zeroRear');
  if (count >= 6) modes.push('middle');
  if (count >= 8) modes.push('all');
  return [...modes,'frontBias','rearBias'];
}

// Front first, even though the planner constructs a train from its rear.
// The lead body supplies drive by default. Casters are always unpowered.
export function defaultAxles(body, steering, bodyIndex = 0) {
  const count = body.profile ? 2 : Math.ceil(body.wheels / 2);
  return Array.from({length:count}, (_, index) => {
    const front = index === 0, rear = index === count - 1;
    let mode = 'steer';
    if (steering === 'zero' || steering === 'zeroRear') {
      const caster = steering === 'zero' ? front : rear;
      mode = caster ? 'caster' : 'fixed';
    } else if (steering === 'skid' ||
      (steering === 'front' && !front) || (steering === 'rear' && !rear) ||
      (steering === 'both' && !front && !rear) || (steering === 'middle' && (front || rear))) {
      mode = 'fixed';
    }
    const driven = !body.profile || !body.drive || body.drive === 'both' ||
      (front ? body.drive === 'front' : body.drive === 'rear');
    return {mode, drive:driven && bodyIndex === 0 && mode !== 'caster'};
  });
}

export function defaultJoint(steering) {
  return {mode:steering, length:'standard', limit:60};
}

// The original two-digit modules remain readable. A ratio can now have a
// decimal and a wheel count can have two digits. Only overrides add tokens.
// Example: 1.56bw8twaSff = 1.5:1, six wheels, front pair, width 80%, wide
// tires and three axles. Uppercase means powered, lowercase means passive.
const placementCodes = {
  standard:'', compact:'c', spread:'s', narrow:'n', leading:'f', trailing:'r',
  bogieFront:'b', bogieRear:'d',
};
const tireCodes = {slim:'s', wide:'w'};
const axleCodes = {steer:'s', parallel:'p', fixed:'f', caster:'c'};
const jointCodes = {hinge:'h', hitch:'t', locked:'l', assist:'a'};
const lengthCodes = {standard:'s', long:'l', extra:'x'};
const invert = codes => Object.fromEntries(Object.entries(codes).map(([name, code]) => [code,name]));
const placementNames = invert(placementCodes);
const tireNames = invert(tireCodes);
const axleNames = invert(axleCodes);
const jointNames = invert(jointCodes);
const lengthNames = invert(lengthCodes);
const BODY = /^(0\.75|[12]\.5|[1-6])(10|12|[23468])([csnfrbd]?)(?:w([68]))?(?:t([sw]))?(?:a([spfcSPF]{1,6}))?$/;
const JOINTS = /^j(?:[htla][slx][246]){1,4}$/;

function validAxle(axle) {
  return axle && typeof axle.mode === 'string' && Object.hasOwn(AXLE_MODES, axle.mode) &&
    typeof axle.drive === 'boolean' && !(axle.drive && axle.mode === 'caster');
}

function validJoint(joint) {
  return joint && typeof joint.mode === 'string' && Object.hasOwn(JOINT_MODES, joint.mode) &&
    typeof joint.length === 'string' && Object.hasOwn(JOINT_LENGTHS, joint.length) &&
    JOINT_LIMITS.includes(joint.limit);
}

function validBody(body, count) {
  const {length, wheels, placement = 'standard', width = 1, tire = 'standard', axles} = body;
  if (body.profile !== undefined || body.drive !== undefined ||
      typeof length !== 'number' || !Object.hasOwn(SHAPES, length) ||
      typeof width !== 'number' || !Object.hasOwn(WIDTHS, width) ||
      typeof tire !== 'string' || !Object.hasOwn(TIRES, tire) ||
      !wheelCounts(count).includes(wheels) || !placements(wheels).includes(placement)) return false;
  if (axles === undefined) return true;
  if (!Array.isArray(axles) || axles.length !== Math.ceil(wheels / 2)) return false;
  for (const axle of axles) if (!validAxle(axle)) return false;
  return true;
}

// The same checks apply to edits and decoded keys. A train can be propelled
// from any body, including one behind an unpowered lead vehicle.
function valid({steering, bodies, joints, motorLimit, layout = 'train'}) {
  if (layout !== 'train' || !Array.isArray(bodies) || bodies.length > BODY_LIMIT) return false;
  if (joints !== undefined) {
    if (!Array.isArray(joints) || joints.length !== Math.max(0, bodies.length - 1)) return false;
    for (const joint of joints) if (!validJoint(joint)) return false;
  }
  if (!bodies.length) return steering === 'point' && motorLimit === undefined;
  if (motorLimit !== undefined && !MOTOR_LIMITS.includes(motorLimit)) return false;
  if (!steeringModes(bodies).includes(steering)) return false;
  const front = bodies[0];
  if (front?.profile !== undefined) {
    const {profile, placement = 'standard'} = front;
    const supportedDrive = front.drive === undefined ||
      (profile === INLINE_PROFILE && ['front','rear','both'].includes(front.drive));
    return supportedDrive && bodies.length === 1 && front.wheels === 2 && isCycle(profile) &&
      typeof placement === 'string' && Object.hasOwn(WHEELBASES, placement) &&
      front.length === undefined && front.width === undefined &&
      front.tire === undefined && front.axles === undefined;
  }
  // Missing overrides on the first body imply its preset has drive.
  let powered = front?.axles === undefined;
  for (const body of bodies) {
    if (!body || !validBody(body, bodies.length)) return false;
    if (body.axles?.some(axle => axle.drive)) powered = true;
  }
  return powered;
}

function axleCode({mode, drive}) {
  const code = axleCodes[mode];
  return drive ? code.toUpperCase() : code;
}

function encodeBody(body, steering, index) {
  const {length, wheels, placement = 'standard', width = 1, tire = 'standard', axles} = body;
  let part = String(length) + wheels + placementCodes[placement];
  if (width !== 1) part += 'w' + width * 10;
  if (tire !== 'standard') part += 't' + tireCodes[tire];
  if (axles) {
    const preset = defaultAxles(body, steering, index).map(axleCode).join('');
    const selected = axles.map(axleCode).join('');
    if (selected !== preset) part += 'a' + selected;
  }
  return part;
}

function jointCode({mode, length, limit}) {
  return jointCodes[mode] + lengthCodes[length] + limit / 10;
}

export function buildKey(spec) {
  if (!spec || !valid(spec)) throw new RangeError('Unsupported vehicle layout');
  const {steering, bodies, joints, motorLimit} = spec;
  if (!bodies.length) return 'arrow';
  const {profile, placement = 'standard'} = bodies[0];
  let key = 'build:' + steering + ':';
  if (profile) {
    key += profile + (placement === 'standard' ? '' : ':' + placement);
    const drive = bodies[0].drive;
    if (drive && drive !== 'both') key += ':' + drive + 'Drive';
  } else {
    key += bodies.map((body, i) => encodeBody(body, steering, i)).join('-');
    if (joints?.length) {
      const selected = joints.map(jointCode).join('');
      if (selected !== jointCode(defaultJoint(steering)).repeat(joints.length)) key += ':j' + selected;
    }
  }
  if (motorLimit !== undefined) key += ':m' + motorLimit;
  return key;
}

function decodeBody(part) {
  const match = BODY.exec(part);
  if (!match) return null;
  const [, ratio, wheels, placement, width, tire, axles] = match;
  const body = {length:Number(ratio), wheels:Number(wheels), placement:placementNames[placement]};
  if (width) body.width = Number(width) / 10;
  if (tire) body.tire = tireNames[tire];
  if (axles) body.axles = Array.from(axles, code => ({
    mode:axleNames[code.toLowerCase()], drive:code === code.toUpperCase(),
  }));
  return body;
}

function decodeJoints(token) {
  const joints = [];
  for (let i = 1; i < token.length; i += 3) {
    joints.push({mode:jointNames[token[i]], length:lengthNames[token[i + 1]], limit:10 * token[i + 2]});
  }
  return joints;
}

export function decodeBuild(key) {
  if (typeof key !== 'string' || key.length > 128 || /[^A-Za-z0-9.:-]/.test(key)) return null;
  const [prefix, steering, list, ...extras] = key.split(':');
  if (prefix !== 'build' || !list) return null;
  const spec = {steering, bodies:[]};
  if (extras.at(-1)?.startsWith('m')) {
    const value = extras.pop().slice(1);
    if (String(Number(value)) !== value) return null;
    spec.motorLimit = Number(value);
  }
  if (isCycle(list)) {
    const body = {profile:list, wheels:2, placement:'standard'};
    if (['rearDrive','frontDrive'].includes(extras.at(-1))) body.drive = extras.pop().slice(0,-5);
    if (extras.length > 1) return null;
    if (extras.length) body.placement = extras[0];
    spec.bodies.push(body);
  } else {
    if (extras.length > 1) return null;
    if (extras.length) {
      if (!JOINTS.test(extras[0])) return null;
      spec.joints = decodeJoints(extras[0]);
    }
    for (const part of list.split('-')) {
      const body = decodeBody(part);
      if (!body) return null;
      spec.bodies.push(body);
    }
  }
  return valid(spec) ? spec : null;
}
