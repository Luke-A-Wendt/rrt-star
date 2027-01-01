// Starting points for simulated maneuvers, not manufacturer limits.
// The menu's speed limits are metres/second. The search scores time
// in seconds/metre and pays a fixed penalty per gear change.
import { COSTS, LIMITS, WALL_GRID } from './settings.js';
import { WALL_SPEED_FACTOR } from './steering/clearance.js';

function profile(gridSize, curvature, curvatureRate, clearance,
    forward, reverse, turn, steering, wall, shift) {
  return Object.freeze({
    gridSize, curvature, curvatureRate, clearance,
    forwardCost:1/forward, reverseCost:1/reverse, curveCost:1/turn, rateCost:1/steering,
    slow:WALL_SPEED_FACTOR/wall, shift,
  });
}

const point = Object.freeze({
  gridSize:WALL_GRID, curvature:LIMITS.curvature, curvatureRate:LIMITS.curvatureRate,
  clearance:LIMITS.wallClearance, ...COSTS,
});

// Each row is keyed by the stable vehicle ID, independent of menu order.
// Long articulated vehicles favor broad turns and fewer reversals.
// Skid-steer equipment and robots can change direction much more cheaply.
const presets = new Map([
  // Vehicle                               grid   k    dk/ds   gap    fwd  rev   turn  rate  wall  shift
  ['passenger-car',                 profile( 8,   .5,   .5,   .375,    8,   2,    1,    2,  .1,    2)],
  ['four-wheel-steer-car',          profile( 8,   .5,    1,   .375,    8,   2,    1,    2,  .1,    2)],
  ['pickup-truck',                  profile( 8,  .25,  .25,     .5,    8,   1,    1,    1,  .1,    2)],
  ['rigid-truck',                   profile(16, .125,  .25,     .5,    8,   1,    1,    1, .05,    4)],
  ['semi-trailer-truck',            profile(32, .125, .125,   .625,    4,  .5,   .5,   .5, .05,    8)],
  ['car-with-utility-trailer',      profile(16,  .25,  .25,     .5,    4,  .5,   .5,    1, .05,    4)],
  ['truck-with-full-trailer',       profile(32, .125, .125,   .625,    4,  .5,   .5,   .5, .05,    8)],
  ['double-semi-trailer',           profile(32, .125, .125,    .75,    4, .25,   .5,   .5, .05,   16)],
  ['road-train',                    profile(64, .125, .125,      1,    4, .25,   .5,   .5,.025,   32)],
  ['transit-bus',                   profile(32, .125,  .25,     .5,    8,   1,    1,    1, .05,    4)],
  ['multi-axle-coach',              profile(32, .125,  .25,     .5,    8,   1,    1,    1, .05,    4)],
  ['articulated-bus',               profile(32, .125, .125,   .625,    8,  .5,   .5,    1, .05,    8)],
  ['bi-articulated-bus',            profile(32, .125, .125,    .75,    4, .25,   .5,   .5, .05,   16)],
  ['trackless-tourist-train',       profile(32, .125, .125,   .625,    4, .25,   .5,   .5, .05,    8)],

  // Cycles and personal mobility
  ['bicycle',                       profile( 4,    1,    2,   .125,    4,  .5,    1,    1,  .1,    2)],
  ['bicycle-with-trailer',          profile( 4,   .5,    1,    .25,    4, .25,   .5,   .5, .05,    4)],
  ['motorcycle',                    profile( 4,   .5,    1,    .25,    8,  .5,    1,    1,  .1,    2)],
  ['scooter',                       profile( 4,    1,    2,    .25,    4,  .5,    1,    1,  .1,    1)],
  ['delta-tricycle',                profile( 4,    1,    2,    .25,    4,  .5,   .5,    1,  .1,    1)],
  ['tadpole-tricycle',              profile( 4,    1,    2,    .25,    4,  .5,   .5,    1,  .1,    1)],
  ['powered-wheelchair',            profile( 4,    2,    4,   .125,    2,   1,   .5,   .5,  .1,  .25)],
  ['segway',                        profile( 4,    2,    4,   .125,    2,   1,   .5,   .5,  .1,  .25)],
  ['unicycle',                      profile( 4,    2,    4,   .125,    2,  .5,   .5,   .5,  .1,   .5)],

  // Industrial and agricultural machinery
  ['agricultural-tractor',          profile( 8,  .25,   .5,     .5,    4,   2,    1,    1,  .1,    1)],
  ['tractor-with-agricultural-implement',profile(16, .25,.25, .625,    4,  .5,   .5,   .5, .05,    4)],
  ['articulated-agricultural-tractor',profile(16,.25, .25,    .625,    4,   1,   .5,    1, .05,    2)],
  ['forklift',                      profile( 4,   .5,    1,    .25,    2,   2,   .5,   .5,  .1,   .5)],
  ['zero-turn-mower',               profile( 4,    2,    4,    .25,    2,   1,   .5,   .5,  .1,  .25)],
  ['skid-steer-loader',             profile( 4,    1,    2,   .375,    2,   2,   .5,   .5,  .1,   .5)],
  ['tracked-skid-steer-loader',     profile( 4,    1,    2,   .375,    2,   2,   .5,   .5,  .1,   .5)],
  ['tracked-excavator',             profile( 8,   .5,    1,   .625,    1,   1,  .25,   .5, .05,   .5)],
  ['bulldozer',                     profile( 8,   .5,    1,   .625,    2,   2,   .5,   .5, .05,    1)],
  ['articulated-wheel-loader',      profile(16,  .25,   .5,     .5,    4,   2,   .5,    1, .05,    1)],
  ['rigid-dump-truck',              profile(16, .125,  .25,   .625,    4,   1,   .5,    1, .05,    4)],
  ['articulated-dump-truck',        profile(16, .125,  .25,    .75,    4,   1,   .5,   .5, .05,    4)],
  ['road-roller',                   profile( 8,  .25,   .5,   .375,    2,   2,   .5,   .5, .05,   .5)],
  ['articulated-road-roller',       profile( 8,   .5,   .5,    .50,    2,   2,   .5,   .5, .05,   .5)],
  ['tank',                          profile(16,   .5,    1,    .75,    4,   2,   .5,    1, .05,    1)],
  ['mobile-crane',                  profile(16, .125, .125,    .75,    4,   1,   .5,   .5, .05,    4)],
  ['airport-tug',                   profile( 8,   .5,    1,     .5,    4,   2,    1,    1,  .1,    1)],
  ['airport-baggage-train',         profile(16, .125,  .25,     .5,    4,  .5,   .5,   .5, .05,    4)],
  ['modular-heavy-transporter',     profile(32, .125, .125,    .75,    1,   1,  .25,  .25,.025,    1)],
  ['articulated-tracked-carrier',   profile(16,  .25,  .25,   .625,    2,   1,   .5,   .5, .05,    2)],
  ['articulated-mining-vehicle',    profile(32, .125, .125,    .75,    2,   1,   .5,   .5,.025,    4)],

  // Small robots
  ['six-wheel-rover',               profile( 4,    1,    2,    .25,    2,   2,   .5,   .5,  .1,    0)],
  ['mecanum-wheel-robot',           profile( 4,    4,    8,   .125,    1,   1,   .5,   .5,  .2,    0)],
  ['swerve-drive-robot',            profile( 4,    4,    8,   .125,    2,   2,   .5,   .5,  .2,    0)],
  ['multi-segment-robotic-rover',   profile( 8,    1,    2,    .25,    1,   1,  .25,   .5,  .1,    0)],
]);

export function vehicleDefaults(key) {
  return presets.get(key) ?? point;
}
