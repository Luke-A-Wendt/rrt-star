// The menu and mechanical model share a definition so wheel and body
// counts cannot drift apart.
// Bodies and axles are listed front to rear. Uppercase denotes a powered
// axle: S steers, F is fixed, c is a free caster.
const axleModes = {s:'steer', f:'fixed', c:'caster'};
function chassis(length, pattern, options = {}) {
  const axles = [...pattern].map(code => ({
    mode: axleModes[code.toLowerCase()], drive: code !== code.toLowerCase(),
  }));
  const single = ['drum', 'inline', 'unicycle'].includes(options.gear);
  const wheels = single ? axles.length : 2 * axles.length - (options.singleAxle == null ? 0 : 1);
  return {length, axles, wheels, placement:'standard', width:1, tire:'standard', ...options};
}

const tracks = length => chassis(length, 'F', {gear:'tracks'});
const joint = mode => ({mode, length:'standard', limit:60});
const tow = (length, pattern = 'ff') => chassis(length, pattern, {placement:'bogieRear'});
const wide = {tire:'wide'};
const tandem = {placement:'bogieRear', tire:'wide'};
const models = new Map();

function vehicle(name, steering, control, bodies, widthMetres, balance = false) {
  const key = name.toLowerCase().replaceAll(' ', '-');
  const contacts = bodies.reduce((sum, body) => sum + body.wheels, 0);
  const unit = ({tracks:'track', drum:'drum'})[bodies[0].gear] ?? 'wheel';
  const runningGear = contacts + ' ' + unit + (contacts === 1 ? '' : 's');
  const joints = bodies.slice(1).map(() => joint(control));
  models.set(key, {steering:control, bodies, widthMetres, joints, balance});
  return Object.freeze({key, name, steering, runningGear, bodies:bodies.length, balance});
}

function cycle(name, steering, profile, dimensions) {
  return vehicle(name, steering, 'front',
    [{profile, dimensions, wheels:2, placement:'standard', drive:'rear'}], dimensions.width, true);
}

// Point uses the planner's existing body-free mode, outside the mechanical fleet.
export const POINT = Object.freeze({
  key:'arrow', name:'Point', bodies:0, balance:false,
  runningGear:'No vehicle body', steering:'Curvature-limited motion',
});

// Representative dimensions for this simulation, in metres. These are
// approximate machine footprints, excluding people and projecting mirrors.
// The final number in vehicle() gives the widest housing in the straight
// assembly. Each chassis length is a multiple of that chassis's own width.
// Single-track profiles give the wheelbase, wheel radius, tire and body widths.
export const FLEET = Object.freeze([
  vehicle('Passenger car', 'Front Ackermann · front drive', 'front', [chassis(2.5, 'Sf')], 1.8),
  cycle('Bicycle', 'Front steer · pedal drive', 'bicycle',
    {base:1.1232, radius:.312, tire:.07072, width:.1248}),
  cycle('Motorcycle', 'Front steer · rear drive', 'motorcycle',
    {base:1.45, radius:.31, tire:.15, width:.65}),
  cycle('Scooter', 'Front steer · rear drive', 'scooter',
    {base:1.25, radius:.24, tire:.11, width:.55}),
  vehicle('Pickup truck', 'Front Ackermann · rear drive', 'front', [chassis(2.75, 'sF', wide)], 2),
  vehicle('Rigid truck', 'Front steer · tandem rear drive', 'front', [chassis(3, 'sFF', tandem)], 2.5),
  vehicle('Semi-trailer truck', 'Front steer · fifth-wheel hitch', 'hitch',
    [chassis(1.5, 'sFF', tandem), tow(4.5)], 2.5),
  vehicle('Agricultural tractor', 'Front steer · all-wheel drive', 'front', [chassis(1.8, 'SF', wide)], 2.4),
  vehicle('Transit bus', 'Front steer · rear drive', 'front', [chassis(4.8, 'sF', {placement:'compact'})], 2.5),
  vehicle('Car with utility trailer', 'Front steer and drive · passive drawbar', 'hitch',
    [chassis(2.5, 'Sf'), chassis(1.5, 'f', {width:.8})], 1.8),
  vehicle('Forklift', 'Rear steer · front drive', 'rear', [chassis(2, 'Fs', {placement:'spread'})], 1.2),
  vehicle('Delta tricycle', 'Single front steer · rear drive', 'front', [chassis(2, 'sF', {singleAxle:0})], .9),
  vehicle('Rigid dump truck', 'Front steer · rear tandem drive', 'front', [chassis(2.8, 'sFF', tandem)], 2.5),
  vehicle('Powered wheelchair', 'Differential drive · four casters', 'skid', [chassis(1.6, 'cFc')], .7),
  vehicle('Zero-turn mower', 'Differential drive · front casters', 'zero', [chassis(1.25, 'cF', wide)], 1.5),
  vehicle('Tracked excavator', 'Differential track drive', 'skid', [tracks(1.4)], 3),
  vehicle('Skid-steer loader', 'Differential skid steering', 'skid', [chassis(1.6, 'FF', wide)], 1.8),
  vehicle('Articulated wheel loader', 'Powered center hinge · all-wheel drive', 'hinge',
    [chassis(1, 'F', wide), chassis(1, 'F', wide)], 2.6),
  vehicle('Multi-axle coach', 'Front and tag axle steer · rear drive', 'frontBias',
    [chassis(5, 'sFs', {placement:'bogieRear'})], 2.5),
  vehicle('Bulldozer', 'Differential track drive', 'skid', [tracks(1.4)], 3.2),
  vehicle('Truck with full trailer', 'Steered drawbar · passive hitch', 'hitch',
    [chassis(3, 'sFF', tandem), chassis(2.5, 'sf')], 2.5),
  vehicle('Tractor with agricultural implement', 'Front steer · passive hitch', 'hitch',
    [chassis(1.8, 'SF', wide), chassis(.8, 'f', {width:1.25, tire:'wide'})], 3),
  vehicle('Tracked skid-steer loader', 'Differential track drive', 'skid', [tracks(1.6)], 1.9),
  vehicle('Articulated bus', 'Front steer · passive articulation', 'hitch',
    [chassis(3.8, 'sF'), chassis(2.8, 'f')], 2.5),
  vehicle('Bicycle with trailer', 'Front steer · passive hitch', 'hitch',
    [chassis(5, 'sF', {gear:'inline', width:.46}), chassis(1.3, 'f')], .76, true),
  vehicle('Articulated dump truck', 'Powered center hinge · all-wheel drive', 'hinge',
    [chassis(1.25, 'F', wide), chassis(2.5, 'FF', wide)], 2.8),
  vehicle('Road roller', 'Front drum steer · drum drive', 'front', [chassis(1.8, 'SF', {gear:'drum'})], 1.8),
  vehicle('Articulated road roller', 'Powered center hinge · drum drive', 'hinge',
    [chassis(.85, 'F', {gear:'drum'}), chassis(.85, 'F', {gear:'drum'})], 2),
  vehicle('Tank', 'Differential track drive', 'skid', [tracks(2.05)], 3.4),
  vehicle('Mobile crane', 'Multi-axle steer · all-wheel drive', 'all', [chassis(4.5, 'SSSSS')], 2.8),
  vehicle('Four-wheel-steer car', 'Coordinated front and rear steer', 'both', [chassis(2.5, 'SS')], 1.8),
  vehicle('Tadpole tricycle', 'Dual front steer · single rear drive', 'front', [chassis(2, 'sF', {singleAxle:1})], .9),
  vehicle('Segway', 'Differential wheel drive', 'skid', [chassis(.75, 'F', wide)], .65, true),
  vehicle('Double semi-trailer', 'Front steer · two passive hitches', 'hitch',
    [chassis(1.5, 'sFF', tandem), tow(3.5), tow(3.5)], 2.5),
  vehicle('Articulated agricultural tractor', 'Powered hinge · all-wheel drive', 'hinge',
    [chassis(1.3, 'F', wide), chassis(1, 'F', wide)], 2.8),
  vehicle('Airport tug', 'Four-wheel steer · all-wheel drive', 'both', [chassis(1.6, 'SS', wide)], 2.4),
  vehicle('Airport baggage train', 'Front steer · three drawbars', 'hitch',
    [chassis(1.5, 'sF'), chassis(1.4, 'sf'), chassis(1.4, 'sf'), chassis(1.4, 'sf')], 1.5),
  vehicle('Unicycle', 'Single-wheel drive · lean steering', 'skid',
    [chassis(1.65, 'F', {gear:'unicycle', tire:'wide'})], .45, true),
  vehicle('Road train', 'Front steer · three passive hitches', 'hitch',
    [chassis(1.5, 'sFF', tandem), tow(4), tow(4), tow(4)], 2.5),
  vehicle('Trackless tourist train', 'Front steer · passive drawbars', 'hitch',
    [chassis(2, 'sF'), chassis(2.5, 'sf'), chassis(2.5, 'sf')], 2),
  vehicle('Bi-articulated bus', 'Front steer · two passive joints', 'hitch',
    [chassis(3.5, 'sF'), chassis(2.5, 'f'), chassis(2.5, 'f')], 2.5),
  vehicle('Six-wheel rover', 'Coordinated steer · six-wheel drive', 'both', [chassis(1.8, 'SFS', wide)], 1.2),
  vehicle('Mecanum-wheel robot', 'Independent drive · angled rollers', 'skid', [chassis(1.2, 'FF', {gear:'mecanum'})], .6),
  vehicle('Swerve-drive robot', 'Independent wheel steer and drive', 'both', [chassis(1, 'SS', wide)], .8),
  vehicle('Modular heavy transporter', 'Independent axle steer · all-wheel drive', 'all', [chassis(5.5, 'SSSSSSSS')], 3),
  vehicle('Articulated tracked carrier', 'Powered hinge · differential tracks', 'hinge', [tracks(1.7), tracks(1.5)], 2.4),
  vehicle('Articulated mining vehicle', 'Two powered hinges · all-wheel drive', 'hinge',
    [chassis(1.5, 'F'), chassis(2.5, 'FF'), chassis(1.5, 'F')], 3),
  vehicle('Multi-segment robotic rover', 'Four actuated hinges · wheel motors', 'hinge',
    Array.from({length:5}, () => chassis(1, 'F')), .5),
]);

export function fleetSpec(key) {
  return models.get(key);
}
