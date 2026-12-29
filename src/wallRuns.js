import { WALL_GRID } from './settings.js';

// Consecutive closed faces on the same grid line form a continuous wall.
// Around a doorway the grid line marks the inside face of the corridor.
export function wallRuns({ cols, segments, mask, xLines, yLines, halls, corridors }) {
  const verticalRuns = [], horizontalRuns = [], runs = [];
  const jambs = new Set();
  for (const { x, y, X, Y } of corridors) {
    // Include T junctions along the entire rail. Their end caps
    // must also stay out of the clear strip between the doorways.
    for (let u = x; u <= X; u += WALL_GRID) {
      for (let v = y; v <= Y; v += WALL_GRID) jambs.add(u + ',' + v);
    }
  }
  for (let i = 0; i < segments.length; i++) {
    if (!mask[i]) continue;
    const { a, b } = segments[i];
    const vertical = b - a === 1;
    const col = b % cols, row = Math.floor(b / cols);
    const x = xLines[col], y = yLines[row];
    const last = vertical ? verticalRuns : horizontalRuns;
    const axis = vertical ? col : row;
    const side = halls[a] - halls[b];
    let run = last[axis];
    if (!run || run.side !== side || run.line[2] !== x || run.line[3] !== y) {
      run = { line: [x, y, x, y], faces: [], side };
      last[axis] = run;
      runs.push(run);
    }
    if (vertical) run.line[3] = yLines[row + 1];
    else run.line[2] = xLines[col + 1];
    run.faces.push(i);
  }
  for (const run of runs) {
    const [x, y, X, Y] = run.line;
    run.flushStart = !run.side && jambs.has(x + ',' + y);
    run.flushEnd = !run.side && jambs.has(X + ',' + Y);
  }
  return runs;
}
