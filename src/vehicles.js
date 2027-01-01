// All geometry comes from the same module compiler, including saved drives.
import { construction, buildBoxes, buildParts } from './construction.js';
import { SAVED_BUILDS } from './buildSchema.js';

// Compatibility handles for older drive snapshots.
export const VEHICLE_NAMES = Object.freeze({
  arrow:'Point', car:'Front steer', rearSteer:'Rear steer', fourWheel:'Both ends',
  bus:'Steerable ends', loader:'Driven hinge', semi:'Single hitch', double:'Two hitches',
});

export function vehicleKind(value) {
  return construction(value) ? value : 'arrow';
}

export function hasBody({vehicle}) {
  return !!vehicle && vehicle !== 'arrow' && (Object.hasOwn(SAVED_BUILDS, vehicle) || !!construction(vehicle));
}

export const needsSettledRate = kind => !!construction(kind)?.articulated;
// Mechanical capability only. The planner always follows bounded curves.
export const canPivot = kind => !!construction(kind)?.pivot;
export const bodyRadius = kind => construction(kind)?.reach ?? 0;
export const curvatureReach = kind => construction(kind)?.bendReach ?? 0;
export const noseIndex = kind => construction(kind)?.nose ?? 0;

export function createFootprint(kind) {
  return Array.from({length:construction(kind)?.boxCount ?? 0}, () => ({}));
}

export function vehicleBoxes(kind, x, y, h, k = 0, boxes = createFootprint(kind)) {
  const model = construction(kind);
  return model ? buildBoxes(model, boxes, x, y, h, k) : boxes;
}

export function vehicleParts(kind, k = 0, rate = 0, spin = 0) {
  const model = construction(kind);
  if (!model) return {panels:[], links:[], wheels:[]};
  const boxes = buildBoxes(model, createFootprint(kind), 0, 0, 0, k);
  return buildParts(model, boxes, k, rate, spin);
}
