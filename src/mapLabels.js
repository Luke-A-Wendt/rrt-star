// Keep human-readable dimensions separate from the compact URL key.
import { COURSE } from './settings.js';

export function dimensions({ width, height }, landscape = false) {
  return landscape ? height + ' × ' + width + ' m' : width + ' × ' + height + ' m';
}

export const mapId = board => board.width + 'x' + board.height;

// Accept saved links with an older map name as well as dimension-only links.
export function mapKey(value, maps) {
  if (Object.hasOwn(maps, value)) return value;
  return Object.keys(maps).find(key => mapId(maps[key]) === value) ?? COURSE.defaultMap;
}

export function labelMap(button, key, board) {
  const label = dimensions(board);
  button.dataset.size = label.replace(' × ', '×');
  button.setAttribute('aria-label', label);
  button.title = label;
}
