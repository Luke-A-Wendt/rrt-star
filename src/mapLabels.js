export function dimensions({ width, height }, landscape = false) {
  return landscape ? height + ' × ' + width + ' m' : width + ' × ' + height + ' m';
}

export function labelMap(button, key, board) {
  const label = dimensions(board);
  button.dataset.size = label.replace(' × ', '×');
  button.setAttribute('aria-label', label);
  button.title = label;
}
