// All parts are drawn in metres from the steering model. Local +x is the
// vehicle's nose and local +y is the driver's left.
import {vehicleParts} from '../vehicles.js';
import {black, fill, line, orangeInk, stroke} from './canvas.js';

export const DRIVER_INK = orangeInk;
export const GOAL_INK = orangeInk;
const DRIVER = {body: DRIVER_INK, rubber: '#343434', link: '#535353'};
const GOAL = {body: GOAL_INK, rubber: '#555555', link: '#494949'};

function enterPart(ctx, {x, y, c, s}) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(s, c));
}

// Inset the contour to keep all ink inside the checked rectangle, including
// the corners of turned wheels. Scale its thickness down for narrow parts.
function rectangle(ctx, {hx, hy}, color, rounded = false) {
  const edge = Math.min(.026, .16 * hx, .16 * hy);
  const radius = rounded ? Math.min(.27 * hy, .6 * hx) : 0;
  ctx.beginPath();
  ctx.roundRect(edge - hx, edge - hy, 2 * (hx - edge), 2 * (hy - edge), radius);
  stroke(ctx, black, 2 * edge);
  fill(ctx, color);
}

// Keep tread and roller details inside each contact rectangle. Their
// dimensions scale with the model in both the menu and the follow view.
function drawTread(ctx, {hx, hy, gear, rollerSlope}) {
  ctx.lineCap = 'butt';
  ctx.beginPath();
  if (gear === 'tracks') {
    const count = Math.min(22, Math.max(9, Math.round(2.7 * hx / hy)));
    const pitch = 1.86 * hx / count;
    for (let i = 0; i < count; i++) {
      const x = (i + .5 - count / 2) * pitch;
      line(ctx, x, -.78 * hy, x, .78 * hy);
    }
    stroke(ctx, '#737373', .45 * pitch);
  } else if (gear === 'drum') {
    // The steel roller spans the body transversely.
    line(ctx, -.32 * hx, -.88 * hy, -.32 * hx, .88 * hy);
    stroke(ctx, '#989898', .26 * hx);
    ctx.beginPath();
    for (const y of [-.73 * hy, .73 * hy]) line(ctx, -.86 * hx, y, .86 * hx, y);
    stroke(ctx, black, .10 * hx);
  } else {
    const d = Math.min(.58 * hy, .35 * hx);
    for (const x of [-.41 * hx, 0, .41 * hx]) {
      line(ctx, x - d, -rollerSlope * d, x + d, rollerSlope * d);
    }
    stroke(ctx, '#929292', .15 * hx);
  }
}

export function drawVehicle(ctx, kind, pose, ppm, x, y, target = false) {
  const {h, k = 0, rate = 0, spin = 0} = pose;
  const {panels, links, wheels} = vehicleParts(kind, k, rate, spin);
  const ink = target ? GOAL : DRIVER;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-h);
  ctx.scale(ppm, -ppm);

  for (const link of links) {
    enterPart(ctx, link);
    rectangle(ctx, link, ink.link);
    ctx.restore();
  }
  for (const panel of panels) {
    enterPart(ctx, panel);
    rectangle(ctx, panel, ink.body);
    ctx.restore();
  }
  for (const wheel of wheels) {
    enterPart(ctx, wheel);
    rectangle(ctx, wheel, wheel.gear === 'drum' ? '#636363' : ink.rubber, true);
    if (wheel.gear === 'tracks' || wheel.gear === 'drum' || wheel.gear === 'mecanum') drawTread(ctx, wheel);
    ctx.restore();
  }
  ctx.restore();
}
