// The article and planner share the compiled metric geometry. World y is up.
import { construction } from './construction.js';
import { FLEET, POINT } from './fleet.js';
import { vehicleDefaults } from './vehicleDefaults.js';
import { WALL_SPEED_FACTOR } from './steering/clearance.js';
import { vehicleBoxes } from './vehicles.js';
import { drawVehicle } from './render/vehicles.js';

const { abs, cos, sin, min, max, PI } = Math;
const number = value => String(Number(value.toFixed(5)));

function reference(model) {
  if (!model) return 'Path position';
  if (model.articulated) return 'Rearmost body center';
  if (model.profile) return 'Rear hub';
  if (model.steering === 'rear') return 'Front axle midpoint';
  if (model.steering === 'frontBias') return 'Halfway from axle span midpoint to rear axle';
  if (model.steering === 'zero') return 'Rear drive axle midpoint';
  if (model.steering === 'front') {
    return model.modules[0].gear === 'drum' ? 'Rear drum center' : 'Rearmost axle midpoint';
  }
  return 'Body center';
}

export function modelInfo(key) {
  const model = construction(key);
  const preset = vehicleDefaults(key);
  const offset = model?.profile ? (model.rearX + model.frontX) / 2 : model?.offset;
  const point = reference(model);
  return {point, preset, offset, length:model?.length ?? 0, width:model?.width ?? 0};
}

// Keep the reference at the center, fitting the projected corners of every
// housing, exposed tire and arm at the current curvature and heading.
export function modelFrame(key, h, k, width, height) {
  const boxes = vehicleBoxes(key, 0, 0, h, k);
  let rx = 0, ry = 0;
  for (const {x, y, c, s, hx, hy} of boxes) {
    rx = max(rx, abs(x) + abs(c)*hx + abs(s)*hy);
    ry = max(ry, abs(y) + abs(s)*hx + abs(c)*hy);
  }
  const ppm = boxes.length ? .44 * min(width / rx, height / ry) : height / 5;
  const count = construction(key)?.modules?.length ?? (boxes.length ? 1 : 0);
  return {ppm, centers:boxes.slice(0, count)};
}

export function renderModel(ctx, width, height, key, h, k) {
  const {ppm, centers} = modelFrame(key, h, k, width, height);
  const x = width / 2, y = height / 2;
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#ffffff26';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-x, 0);
  ctx.lineTo(x, 0);
  ctx.moveTo(0, -y);
  ctx.lineTo(0, y);
  ctx.stroke();
  drawVehicle(ctx, key, {h, k, rate:0}, ppm, 0, 0);

  // The osculating circle is tangent at the origin. Its center in the
  // rotated canvas frame is (0, −ppm/k). At k = 0 the path is a line.
  ctx.save();
  ctx.rotate(-h);
  ctx.beginPath();
  if (k) {
    const r = ppm / k;
    ctx.arc(0, -r, abs(r), 0, 2 * PI);
  } else {
    ctx.moveTo(-width, 0);
    ctx.lineTo(width, 0);
  }
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = '#092033a8';
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = '#a4dfff';
  ctx.lineWidth = 1.7;
  ctx.stroke();
  ctx.setLineDash([]);
  const tip = min(78, .32 * height);
  ctx.beginPath();
  ctx.moveTo(0, -2);
  ctx.lineTo(tip - 12, -2);
  ctx.lineTo(tip - 13, -6);
  ctx.lineTo(tip, 0);
  ctx.lineTo(tip - 13, 6);
  ctx.lineTo(tip - 12, 2);
  ctx.lineTo(0, 2);
  ctx.closePath();
  ctx.strokeStyle = '#082133';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#4dbaff';
  ctx.fill();
  ctx.restore();

  function dot(x, y, r, color) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2*PI);
    ctx.fillStyle = color;
    ctx.fill();
  }
  for (const c of centers) {
    const u = c.x*ppm, v = -c.y*ppm;
    const size = abs(u) + abs(v) < .001 ? 8 : 5;
    dot(u, v, size+1.5, '#101a21');
    dot(u, v, size, '#fff');
    dot(u, v, size-2, '#101a21');
  }
  dot(0, 0, 6, '#062239');
  dot(0, 0, 4.5, '#4dbaff');
  ctx.restore();
}

function showPreset(p, list) {
  const values = [
    ['Max curvature', p.curvature, 'm⁻¹'], ['Max curvature rate', p.curvatureRate, 'm⁻²'],
    ['Min wall clearance', p.clearance, 'm'], ['Obstacle grid size', p.gridSize, 'm'],
    ['Forward', 1/p.forwardCost, 'm/s'], ['Reverse', 1/p.reverseCost, 'm/s'],
    ['At max curvature', 1/p.curveCost, 'm/s'], ['At max curvature rate', 1/p.rateCost, 'm/s'],
    ['At min wall clearance', WALL_SPEED_FACTOR/p.slow, 'm/s'], ['Cost per shift', p.shift, 's'],
  ];
  list.replaceChildren();
  for (const [label, value, unit] of values) {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const entry = document.createElement('dd');
    term.textContent = label;
    entry.textContent = number(value) + ' ' + unit;
    row.append(term, entry);
    list.append(row);
  }
}

export function setupModelDemo(figure) {
  if (!figure) return;
  const get = id => figure.querySelector('#' + id);
  const canvas = get('model-geometry');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const select = get('model-key'), angle = get('model-angle'), curve = get('model-k');
  const fleet = [POINT, ...[...FLEET].sort((a, b) => a.name.localeCompare(b.name, 'en'))];
  for (const {key, name} of fleet) {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = name;
    select.append(option);
  }
  select.value = 'passenger-car';
  let info;
  function draw() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(canvas.width/width, 0, 0, canvas.height/height, 0, 0);
    const k = info.preset.curvature * Number(curve.value) / 100;
    renderModel(ctx, width, height, select.value, Number(angle.value)*PI/180, k);
    const heading = angle.value + '°', curvature = number(k) + ' m⁻¹';
    get('angle-value').textContent = heading;
    get('k-value').textContent = curvature;
    angle.setAttribute('aria-valuetext', heading);
    curve.setAttribute('aria-valuetext', curvature);
    get('model-radius').textContent = k ? number(abs(1/k)) + ' m' : '∞ (straight)';
    canvas.setAttribute('aria-label', select.selectedOptions[0].textContent + ', ' +
      info.point.toLowerCase() + ', heading ' + heading + ', curvature ' + curvature);
  }
  function changeModel() {
    info = modelInfo(select.value);
    const {point, offset, length, width, preset} = info;
    get('model-point').textContent = point;
    get('model-offset').textContent = offset == null ? '—' :
      (offset > 0 ? '+' : '') + number(offset) + ' m';
    get('model-dimensions').textContent = number(length) + ' × ' + number(width) + ' m';
    showPreset(preset, get('model-defaults'));
    draw();
  }
  figure.hidden = false;
  changeModel();
  select.addEventListener('change', changeModel);
  angle.addEventListener('input', draw);
  curve.addEventListener('input', draw);
  if ('ResizeObserver' in window) new ResizeObserver(draw).observe(canvas);
  else window.addEventListener('resize', draw);
}
