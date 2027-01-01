import { FLEET, POINT } from '../fleet.js';
import { drawVehicleIcon } from '../render/vehicleIcon.js';

const pinned = [
  POINT,
  FLEET.find(v => v.key === 'passenger-car'),
  FLEET.find(v => v.key === 'semi-trailer-truck'),
];

function menuOrder() {
  const vehicles = FLEET.filter(v => !pinned.includes(v));
  for (let i = vehicles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [vehicles[i], vehicles[j]] = [vehicles[j], vehicles[i]];
  }
  return [...pinned, ...vehicles];
}

function label(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function makeOption(vehicle, index) {
  const {name, bodies, runningGear, steering} = vehicle;
  const row = document.createElement('div');
  row.className = 'vehicle-option';
  row.id = 'vehicle-option-' + index;
  row.setAttribute('role', 'option');

  const icon = document.createElement('canvas');
  icon.setAttribute('aria-hidden', 'true');
  const description = document.createElement('div');
  const bodyCount = bodies + (bodies === 1 ? ' body' : ' bodies');
  const hardware = label('span', 'running-gear', bodies ? runningGear + ' · ' + bodyCount : runningGear);
  description.append(label('strong', '', name), hardware, label('span', 'actuation', steering));
  row.append(icon, description);
  return {row, icon, vehicle};
}

// Keep keyboard focus separate from the selected vehicle. Moving through
// a long list must never discard a drive until the user confirms a choice.
export class VehiclePicker {
  constructor(element, controls, onUnavailable) {
    this.controls = controls;
    this.onUnavailable = onUnavailable;
    this.button = element('vehicle');
    this.icon = element('vehicle-icon');
    this.name = element('vehicle-name');
    this.list = element('vehicle-list');
    this.options = menuOrder().map(makeOption);
    this.options.forEach(({row}, index) => {
      row.onclick = () => this.choose(index);
      this.list.append(row);
    });

    this.button.onclick = () => this.open ? this.close() : this.show();
    const picker = element('vehicle-picker');
    picker.onkeydown = event => this.key(event);
    document.addEventListener('pointerdown', event => {
      if (!this.open || picker.contains(event.target)) return;
      this.close(false);
      // A dismissal on the map should never cut a branch.
      if (event.target === element('overlay') || event.target === element('path-chart')) event.stopPropagation();
    }, true);
    document.addEventListener('focusin', event => {
      if (this.open && !picker.contains(event.target)) this.close(false);
    });

    this.syncSelection();
    this.observer = new ResizeObserver(() => {
      drawVehicleIcon(this.icon, this.options[this.selected].vehicle.key);
      if (this.open) this.drawList();
    });
    this.observer.observe(this.icon);
    this.observer.observe(this.list);
  }

  get open() { return !this.list.hidden; }

  syncSelection() {
    this.selected = this.options.findIndex(({vehicle}) => vehicle.key === this.controls.preferences.vehicle);
    const current = this.options[this.selected].vehicle;
    this.options.forEach(({row}, i) => row.setAttribute('aria-selected', String(i === this.selected)));
    this.name.textContent = current.name;
    this.button.setAttribute('data-long', String(current.name.length > 30));
    this.button.title = current.name + ' · ' + current.runningGear + ' · ' + current.steering;
    this.button.setAttribute('aria-label', 'Choose vehicle, ' + current.name);
    drawVehicleIcon(this.icon, current.key);
  }

  choose(index) {
    if (index !== this.selected) {
      this.controls.configure({vehicle:this.options[index].vehicle.key});
      this.syncSelection();
      if (index !== this.selected) this.onUnavailable();
    }
    this.close();
  }

  drawList() {
    this.options.forEach(({icon, vehicle}) => drawVehicleIcon(icon, vehicle.key));
  }

  show() {
    this.list.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    this.search = '';
    this.move(this.selected, 'center');
    this.list.focus({preventScroll:true});
  }

  close(returnFocus = true) {
    this.list.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    if (returnFocus) this.button.focus({preventScroll:true});
  }

  move(index, block = 'nearest') {
    this.options[this.active]?.row.classList.remove('active');
    this.active = Math.min(this.options.length - 1, Math.max(0, index));
    const {row} = this.options[this.active];
    row.classList.add('active');
    this.list.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({block});
  }

  // Match a typed name, or cycle through names with the same first letter.
  find(key) {
    const now = performance.now();
    const letter = key.toLowerCase();
    if (now - this.lastKey > 700 || this.search === letter) this.search = '';
    this.search += letter;
    this.lastKey = now;
    const start = this.active + (this.search.length === 1 ? 1 : 0);
    for (let i = 0; i < this.options.length; i++) {
      const index = (start + i) % this.options.length;
      if (this.options[index].vehicle.name.toLowerCase().startsWith(this.search)) return this.move(index);
    }
  }

  key(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const {key} = event;
    if (!this.open) {
      if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
      event.preventDefault();
      this.show();
      return;
    }
    if (key === 'Tab') return this.close();

    switch (key) {
      case 'ArrowUp': this.move(this.active - 1); break;
      case 'ArrowDown': this.move(this.active + 1); break;
      case 'PageUp': this.move(this.active - 5); break;
      case 'PageDown': this.move(this.active + 5); break;
      case 'Home': this.move(0); break;
      case 'End': this.move(this.options.length - 1); break;
      case 'Enter':
      case ' ': this.choose(this.active); break;
      case 'Escape': this.close(); break;
      default:
        if (key.length !== 1) return;
        this.find(key);
    }
    event.preventDefault();
    event.stopPropagation();
  }
}
