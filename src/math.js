// The diagrams use the planner's geometry without starting the simulation.
import { FLEET } from './fleet.js';
import { vehicleBoxes } from './vehicles.js';
import { drawVehicle } from './render/vehicles.js';
import { wallExample } from './wallExample.js';
import { setupModelDemo } from './mathVehicle.js';

function drawFleet(chart) {
  if (!chart) return;
  const keys = [
    'powered-wheelchair', 'bicycle', 'motorcycle', 'forklift', 'passenger-car',
    'pickup-truck', 'tank', 'rigid-truck', 'transit-bus', 'semi-trailer-truck', 'articulated-bus',
  ];
  const list = chart.querySelector('ol');
  // All canvases have the same 20 m horizontal span. Vary only their
  // height so CSS can resize the whole comparison without distorting it.
  const ppm = 100;
  for (const key of keys) {
    const boxes = vehicleBoxes(key, 0, 0, 0);
    const left = Math.min(...boxes.map(b => b.x - b.hx));
    const length = Math.max(...boxes.map(b => b.x + b.hx)) - left;
    const width = 2 * Math.max(...boxes.map(b => Math.abs(b.y) + b.hy));
    const row = document.createElement('li');
    const label = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = FLEET.find(v => v.key === key).name;
    const size = document.createElement('span');
    size.textContent = length.toFixed(2) + ' × ' + width.toFixed(width < .2 ? 3 : 2) + ' m';
    label.append(name, size);
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.width = 20 * ppm;
    canvas.height = Math.ceil((width + .65) * ppm);
    drawVehicle(canvas.getContext('2d'), key, {h:0}, ppm, -left * ppm, canvas.height / 2);
    row.append(label, canvas);
    list.append(row);
  }
  chart.hidden = false;
}

function setupContents(panel) {
  const narrow = matchMedia('(max-width: 860px)');
  const nav = panel.querySelector('nav');
  const chapters = [...panel.querySelectorAll('li')];
  const links = [...nav.querySelectorAll('a[href^="#"]')];
  const targets = links.map(link => document.getElementById(link.hash.slice(1)));
  const controls = chapters.map(item => item.querySelector('button'));
  let current = -1;
  let activeChapter;

  function expand(button, open) {
    button.setAttribute('aria-expanded', String(open));
    document.getElementById(button.getAttribute('aria-controls')).hidden = !open;
  }

  function select(index) {
    if (index === current) return;
    links[current]?.removeAttribute('aria-current');
    current = index;
    const link = links[index];
    link.setAttribute('aria-current', 'location');
    const chapter = link.closest('li');
    if (chapter !== activeChapter) {
      activeChapter = chapter;
      controls.forEach(button => expand(button, button.closest('li') === chapter));
    }
    if (panel.open && !narrow.matches && !nav.contains(document.activeElement)) {
      const box = link.getBoundingClientRect();
      const view = nav.getBoundingClientRect();
      if (box.top < view.top) nav.scrollTop += box.top - view.top - 10;
      if (box.bottom > view.bottom) nav.scrollTop += box.bottom - view.bottom + 10;
    }
  }

  function followReading() {
    const marker = (narrow.matches ? 80 : 28) + Math.min(100, innerHeight * .09);
    let index = 0;
    for (let i = 1; i < targets.length; i++) {
      if (targets[i].getBoundingClientRect().top > marker) break;
      index = i;
    }
    if (scrollY + innerHeight >= document.documentElement.scrollHeight - 2) index = links.length - 1;
    select(index);
  }

  controls.forEach(button => {
    button.hidden = false;
    button.addEventListener('click', () => expand(button, button.getAttribute('aria-expanded') !== 'true'));
  });
  nav.addEventListener('click', event => {
    if (narrow.matches && event.target.closest('a')) panel.open = false;
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panel.open) {
      panel.open = false;
      panel.querySelector('summary').focus();
    }
  });
  function layout() {
    panel.open = !narrow.matches;
    followReading();
  }
  narrow.addEventListener('change', layout);
  layout();
  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      followReading();
    });
  }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('load', schedule);
  document.fonts?.ready.then(schedule);
}

function setupWallDemo(input) {
  const wallY = Number(document.getElementById('parallel-wall').getAttribute('y'));
  const unitsPerMetre = 26;
  const set = (id, text) => { document.getElementById(id).textContent = text; };
  function update() {
    const gap = Number(input.value);
    const result = wallExample(gap);
    const label = gap.toFixed(2) + ' m';
    input.setAttribute('aria-valuetext', label);
    set('distance-value', label);
    const y = wallY - unitsPerMetre * gap;
    document.getElementById('wall-path').setAttribute('transform', 'translate(0 ' + y + ')');
    document.getElementById('measure').setAttribute('d', `M34 ${y}h12M40 ${y}V${wallY}M34 ${wallY}h12`);
    const dimension = document.getElementById('measure-label');
    dimension.setAttribute('transform', 'translate(24 ' + ((wallY + y) / 2) + ') rotate(-90)');
    dimension.textContent = label;
    set('limiter', result?.limiter ?? 'Blocked');
    set('speed-value', result ? result.speed.toFixed(2) + ' m/s' : '—');
    set('time-value', result ? result.time.toFixed(2) + ' s' : '—');
    set('shift-value', result ? result.withShift.toFixed(2) + ' s' : '—');
  }
  input.addEventListener('input', update);
  input.disabled = false;
  update();
}

setupModelDemo(document.querySelector('.pose-figure'));
drawFleet(document.querySelector('.vehicle-chart'));
setupContents(document.querySelector('.contents'));
setupWallDemo(document.getElementById('wall-distance'));
