// Shared drawing primitives. All coordinates refer to the logical canvas,
// regardless of its physical resolution or the number of meters on screen.
export const blueInk = '#45adff';
export const orangeInk = '#ff8b29';
export const wallInk = '#909090';
export const white = '#ffffff';
export const black = '#0a0a0a';
export const background = black;
export const TAU = 2 * Math.PI;

export function stroke(ctx, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

export function fill(ctx, color) {
  ctx.fillStyle = color;
  ctx.fill();
}

export function box(ctx, x, y, width, height, radius, color) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  fill(ctx, color);
}

export function disc(ctx, x, y, radius, color, outlineWidth = 0) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (outlineWidth) stroke(ctx, color, outlineWidth);
  else fill(ctx, color);
}

export function halo(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color + 'ac');
  gradient.addColorStop(.5, color + '3a');
  gradient.addColorStop(1, color + '00');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

// Append a segment to the current path. Callers can stroke many at once.
export function line(ctx, x1, y1, x2, y2) {
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
}
