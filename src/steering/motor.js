// Optional speed ceiling on powered wheel centers. This bounds ground speed,
// including sideways scrub. It does not simulate torque or wheel inertia.
import {construction} from '../construction.js';
import {curvature, rate} from './curve.js';

const {abs, max, hypot} = Math;
const profiles = new WeakMap();

// For the reference body we know the exact center velocity (1-ky, kx).
// For a train, bound motion through successive pins. An arm of length a
// adds at most a (|k| + |dk/ds| sum |d bend / dk|) per metre.
function poweredHubs(model) {
  if (model.profile) {
    const x = max(model.rearDrive ? -model.rearX : 0, model.frontDrive ? model.frontX : 0);
    return [{x, y:0}];
  }
  const hubs = [];
  let slope = 0, reach = 0, flex = 0;
  for (const {tires, joint} of model.modules) {
    if (joint) {
      reach += joint.a;
      flex += joint.a * slope;
      slope += joint.slopeBound;
    }
    for (const tire of tires) {
      if (!tire.drive) continue;
      if (joint) {
        const radius = hypot(joint.b + tire.x, tire.y);
        hubs.push({reach:reach + radius, flex:flex + slope * radius});
      } else {
        hubs.push({x:model.offset + tire.x, y:abs(tire.y)});
      }
    }
    if (joint) {
      reach += joint.b;
      flex += joint.b * slope;
    }
  }
  return hubs;
}

export function motorProfile(kind) {
  const model = construction(kind);
  if (!model?.motorLimit) return null;
  if (!profiles.has(model)) {
    profiles.set(model, {limit:model.motorLimit, hubs:poweredHubs(model)});
  }
  return profiles.get(model);
}

export function motorPace(profile, k, u) {
  let fastest = 1;
  for (const hub of profile.hubs) {
    const ratio = hub.reach === undefined
      ? hypot(1 + abs(k) * hub.y, k * hub.x)
      : 1 + abs(k) * hub.reach + abs(u) * hub.flex;
    fastest = max(fastest, ratio);
  }
  return fastest / profile.limit;
}

// On a chord, k is cubic and u is quadratic. The maxima of their
// absolute Bernstein coefficients bound both functions between knots.
// This also covers peaks of the combined hub velocity between samples.
export function motorInterval(profile, edge, a, b) {
  const k0 = curvature(edge,a), k1 = curvature(edge,b);
  const u0 = rate(edge,a), u1 = rate(edge,b);
  const ds = edge.sig * edge.length * (b-a);
  const k = max(abs(k0), abs(k0 + ds*u0/3), abs(k1 - ds*u1/3), abs(k1));
  const u = max(abs(u0), abs(u1), abs(2*rate(edge,(a+b)/2) - (u0+u1)/2));
  return motorPace(profile, k, u);
}
