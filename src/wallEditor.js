// Optional wall editing tools. The planner page does not load this module.

import { wallGeometry } from './wallGeometry.js';
import { VIEW_WIDTH, VIEW_HEIGHT } from './settings.js';
import { driveMaps } from './driveMaps.js';

// One immutable history per map. Only release publishes a new revision to the
// search, so preview motion cannot leave an invalid trail of cuts or poses.
export function wallEditor(el, changed) {
  const panel = el('wall-tools');
  const toggle = el('pose-walls');
  const canvas = el('overlay');
  const plans = new Map();
  const G = wallGeometry;
  let board;
  let plan;
  let rev = 0;
  let tool = 'move';
  let snap = true;
  let group = false;
  let selection = [];
  let drag = null;
  let hover = -1;
  let ghost = null;
  let px = 2;
  let validate;
  const button = name => el('wall-' + name);
  const down = (node, on) => node.setAttribute('aria-pressed', String(on));
  const active = () => !panel.hidden;
  const walls = () => plan.walls;
  const picked = i => i < 0 ? [] : group ? G.group(walls(), i) : [i];
  const equal = (a, b) => a === b || a.length === b.length && a.every((r, i) => r.every((v, k) => Math.abs(v - b[i][k]) < 1e-8));
  function display() {
    const on = active();
    down(toggle, on);
    toggle.setAttribute('aria-expanded', String(on));
    el('pose-controls').dataset.editing = String(on);
    if (!on) {
      canvas.style.cursor = 'crosshair';
      return;
    }
    for (const id of ['move', 'draw', 'garage']) {
      down(button(id), tool === id);
    }
    down(button('group'), group);
    down(button('snap'), snap);
    button('undo').disabled = !plan.undo.length;
    button('redo').disabled = !plan.redo.length;
    button('restore').disabled = equal(walls(), board.walls);
    const n = selection.length;
    button('delete').disabled = !n;
    button('rotate').disabled = !n;
    const help = tool === 'draw' ? snap ? 'Tap a grid line to add or remove a segment. Drag to draw.' : 'Drag to draw. Tap for a short wall.' : tool === 'garage' ? 'Tap or drag to place a garage.' : group && n ? n + ' selected · Tap walls to add or drop.' : group ? 'Drag touching walls together.' : n ? 'Drag a round handle to resize.' : 'Drag to move. Group selects touching walls.';
    el('wall-help').textContent = help;
    canvas.style.cursor = tool === 'move' ? 'grab' : 'crosshair';
  }
  function cancel() {
    if (drag) selection = drag.before;
    drag = ghost = null;
    hover = -1;
  }
  function open(on) {
    cancel();
    panel.hidden = !on;
    tool = 'move';
    display();
  }
  function useMap(key) {
    board = driveMaps[key];
    if (!plans.has(key)) plans.set(key, {
      walls: board.walls,
      undo: [],
      redo: []
    });
    plan = plans.get(key);
    rev++;
    open(false);
    selection = [];
    group = false;
  }
  // A new round owns a new undo history. Both endpoints are moving too,
  // so the caller validates this layout against the incoming pair.
  function replaceGrid(next) {
    cancel();
    selection = [];
    group = false;
    plan.walls = next;
    plan.undo.length = plan.redo.length = 0;
    rev++;
    if (active()) display();
  }
  function setValidator(check) {
    validate = check;
  }
  function valid(next, prior) {
    if (!validate) return true;
    const result = validate(board, next);
    if (result === true) return true;
    selection = prior;
    display();
    el('wall-help').textContent = result || 'Keep a free route between 1 and 2.';
    return false;
  }
  function apply(next, ids) {
    plan.walls = next;
    selection = ids;
    rev++;
    drag = ghost = null;
    hover = -1;
    display();
    changed();
  }
  function commit(next, ids = selection, prior = selection) {
    if (equal(walls(), next)) {
      selection = ids;
      display();
      return true;
    }
    if (!valid(next, prior)) return false;
    plan.undo.push({
      walls: walls(),
      ids: prior,
      group
    });
    if (plan.undo.length > 60) plan.undo.shift();
    plan.redo.length = 0;
    apply(next, ids);
    return true;
  }
  function history(src, dst) {
    cancel();
    const h = plan[src].at(-1);
    if (!h || !valid(h.walls, selection)) return;
    plan[src].pop();
    plan[dst].push({
      walls: walls(),
      ids: selection,
      group
    });
    group = h.group;
    tool = 'move';
    apply(h.walls, h.ids);
  }
  button('undo').onclick = () => history('undo', 'redo');
  button('redo').onclick = () => history('redo', 'undo');
  button('restore').onclick = () => {
    cancel();
    if (commit(board.walls, [])) {
      tool = 'move';
      group = false;
      display();
    }
  };
  button('delete').onclick = () => {
    cancel();
    const remove = new Set(selection);
    if (remove.size) commit(walls().filter((_, i) => !remove.has(i)), []);
  };
  button('snap').onclick = () => {
    cancel();
    snap = !snap;
    display();
  };
  button('group').onclick = () => {
    cancel();
    group = !group;
    tool = 'move';
    selection = picked(selection[0] ?? -1);
    display();
  };
  for (const mode of ['move', 'draw', 'garage']) {
    button(mode).onclick = () => {
      cancel();
      tool = mode;
      if (mode !== 'move') selection = [];
      display();
    };
  }
  const bounds = rs => {
    const x = Math.min(...rs.map(r => r[0]));
    const y = Math.min(...rs.map(r => r[1]));
    return [x, y, Math.max(...rs.map(r => r[0] + r[2])) - x, Math.max(...rs.map(r => r[1] + r[3])) - y];
  };
  button('rotate').onclick = () => {
    cancel();
    if (!selection.length) return;
    const [x, y, w, h] = bounds(selection.map(i => walls()[i]));
    const s = board.scale;
    if (h > board.width - 1.12 + 1e-8 || w > board.height - 1.12 + 1e-8) {
      el('wall-help').textContent = 'Too long to turn. Select a shorter section.';
      return;
    }
    const a = Math.max(0.56, Math.min(board.width - 0.56 - h, x + (w - h) / 2));
    const b = Math.max(0.56, Math.min(board.height - 0.56 - w, y + (h - w) / 2));
    const selected = new Set(selection);
    const rotated = walls().map(([l, d, u, v], i) => selected.has(i) ? [a + d - y, b + w - (l - x) - u, v, u] : walls()[i]);
    commit(G.move(rotated, selection, 0, 0, s, snap ? 0.34 : 0));
  };
  function grips(r) {
    const [x, y, w, h] = r;
    return w >= h ? [[x, y + h / 2], [x + w, y + h / 2]] : [[x + w / 2, y], [x + w / 2, y + h]];
  }
  function start(x, y, tol) {
    const before = selection;
    let hit = -1;
    let end = -1;
    if (tool === 'move' && selection.length === 1 && !group) {
      const r = walls()[selection[0]];
      end = grips(r).findIndex(([a, b]) => Math.hypot(x - a, y - b) < Math.min(tol * 1.35, Math.max(r[2], r[3]) * 0.29));
    }
    if (end < 0 && tool === 'move') {
      const i = hit = G.pick(walls(), x, y, tol, selection);
      // Keep the garage as a rigid selection even when it snaps to the map.
      if (!selection.includes(i)) selection = picked(i);
    }
    drag = {
      x,
      y,
      before,
      end,
      tol,
      hit
    };
    hover = -1;
    display();
    canvas.style.cursor = tool === 'move' ? 'grabbing' : 'crosshair';
  }
  function preview(x, y) {
    const s = board.scale;
    const d = snap ? Math.min(0.8, 0.36 * Math.sqrt(s)) : 0;
    const a = drag.x;
    const b = drag.y;
    const n = walls().length;
    const dx = x - a;
    const dy = y - b;
    const tap = Math.hypot(dx, dy) < Math.min(0.55, 0.2 * s, 0.34 * drag.tol);
    if (tool === 'draw') {
      const snapRadius = tap && snap ? Math.max(d, 0.85 * drag.tol) : d;
      // Preserve the actual span of an irregular run when toggling it.
      if (tap && snap) {
        const run = board.lattice.wallRuns.find(({ rect: [x, y, w, h] }) =>
          Math.hypot(a - (x + w / 2), b - (y + h / 2)) < snapRadius);
        if (run) {
          const i = walls().indexOf(run.rect);
          return i >= 0 ? { next: walls(), ids: [i], remove: true }
                        : { next: [...walls(), run.rect], ids: [n] };
        }
      }
      const r = G.draw(walls(), a, b, tap ? a : x, tap ? b : y, s, snapRadius);
      if (snap) for (const i of G.nearby(walls(), r)) {
        if (r.every((v, k) => Math.abs(v - walls()[i][k]) < 1e-8)) {
          return {
            next: walls(),
            ids: [i],
            remove: tap && !!G.segment(a, b, s, snapRadius)
          };
        }
      }
      return {
        next: [...walls(), r],
        ids: [n]
      };
    }
    if (tool === 'garage') return {
      next: [...walls(), ...G.garage(walls(), x, y, s, d)],
      ids: [n, n + 1, n + 2]
    };
    if (tap || !selection.length) return null;
    if (drag.end >= 0) {
      const id = selection[0];
      const r = walls()[id];
      const g = grips(r)[drag.end];
      const next = walls().slice();
      next[id] = G.resize(walls(), id, drag.end, g[0] + dx, g[1] + dy, s, d);
      return {
        next,
        ids: selection
      };
    }
    return {
      next: G.move(walls(), selection, dx, dy, s, d),
      ids: selection
    };
  }
  // Show the exact joints, including a corner shared by two panels. Compute
  // them once for each drag position, outside the simulation render loop.
  function joints(next, ids) {
    const dots = [];
    const skip = new Set(ids);
    for (const i of ids) {
      const [x, y, w, h] = next[i];
      for (const j of G.nearby(walls(), next[i], 1e-7)) {
        if (skip.has(j)) continue;
        const [l, b, u, v] = next[j];
        const dx = Math.max(x, l);
        const dy = Math.max(y, b);
        const X = Math.min(x + w, l + u);
        const Y = Math.min(y + h, b + v);
        if (X >= dx - 1e-7 && Y >= dy - 1e-7 && (Math.abs(dx - X) < 1e-7 || Math.abs(dy - Y) < 1e-7)) {
          dots.push([(dx + X) / 2, (dy + Y) / 2]);
        }
      }
    }
    return dots;
  }
  function pointer(phase, e) {
    if (!active()) return false;
    if (phase === 'cancel') {
      cancel();
      display();
      return true;
    }
    if (phase === 'leave') {
      hover = -1;
      return true;
    }
    const box = canvas.getBoundingClientRect();
    px = VIEW_WIDTH / Math.max(1, box.width);
    const x = (e.clientX - box.left) * px / board.ppm;
    const y = (VIEW_HEIGHT - (e.clientY - box.top) * VIEW_HEIGHT / box.height) / board.ppm;
    if (!Number.isFinite(x + y)) {
      cancel();
      display();
      return true;
    }
    const tol = Math.min(1.8, 0.7 * board.scale, px * (e.pointerType === 'touch' ? 13 : 8) / board.ppm);
    if (phase === 'start') start(x, y, tol);
    if (!drag) {
      hover = tool === 'move' ? G.pick(walls(), x, y, tol, selection) : -1;
      canvas.style.cursor = tool === 'move' ? hover < 0 ? 'default' : 'grab' : 'crosshair';
      return true;
    }
    ghost = preview(x, y);
    if (ghost && snap && phase !== 'end') ghost.joints = joints(ghost.next, ghost.ids);
    if (phase === 'end') {
      const { before: prior, hit } = drag;
      const g = ghost;
      drag = ghost = null;
      // A drag moves a connected component. Taps let a touch user refine
      // its membership, even on large maps with many connected partitions.
      if (!g && tool === 'move' && group && prior.length && hit >= 0) {
        selection = prior.includes(hit) ? prior.filter(i => i !== hit) : [...prior, hit];
      }
      if (g?.remove) {
        // Commit only on release so a drag can still begin on a wall.
        g.next = walls().filter((_, i) => i !== g.ids[0]);
        g.ids = [];
      } else if (g && tool === 'draw' && group) {
        g.ids = G.group(g.next, g.ids[0]);
      }
      if (!g) {
        display();
      } else if (commit(g.next, g.ids, prior) && tool === 'garage') {
        group = true;
        tool = 'move';
        display();
      }
    }
    return true;
  }
  function key(e) {
    if (!active()) return false;
    const k = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && k.toLowerCase() === 'z') {
      button(e.shiftKey ? 'redo' : 'undo').onclick();
    } else if (ctrl && k.toLowerCase() === 'y') {
      button('redo').onclick();
    } else if (k === 'Delete' || k === 'Backspace') {
      button('delete').onclick();
    } else if (k === 'Escape') {
      if (drag) {
        cancel();
        display();
      } else {
        el('pose-cut').click();
      }
    } else if (k.startsWith('Arrow')) {
      const step = e.shiftKey ? 0.5 : 0.1;
      if (selection.length) {
        commit(G.move(walls(), selection, step * ((k === 'ArrowRight') - (k === 'ArrowLeft')), step * ((k === 'ArrowUp') - (k === 'ArrowDown')), board.scale, 0));
      }
    } else {
      return false;
    }
    e.preventDefault?.();
    return true;
  }
  function paint(c) {
    if (!active()) return;
    const ppm = board.ppm;
    const ids = ghost?.ids ?? selection;
    const rs = ghost?.next ?? walls();
    c.save();
    c.setTransform(c.canvas.width / VIEW_WIDTH, 0, 0, c.canvas.height / VIEW_HEIGHT, 0, 0);
    const line = Math.min(ppm * 0.8, Math.max(2, px * 1.6));
    function mark([x, y, w, h], preview, ink) {
      x *= ppm;
      y = VIEW_HEIGHT - (y + h) * ppm;
      w *= ppm;
      h *= ppm;
      c.beginPath();
      c.roundRect(x - 2, y - 2, w + 4, h + 4, 5);
      c.lineWidth = line + 3;
      c.strokeStyle = '#121212';
      c.stroke();
      c.fillStyle = preview ? '#ffffffeb' : '#ffffff4d';
      c.fill();
      c.strokeStyle = ink;
      c.lineWidth = line;
      c.stroke();
    }
    if (ghost && tool === 'move') {
      for (const i of ids) {
        const [x, y, w, h] = walls()[i];
        c.fillStyle = '#131313bf';
        c.fillRect(x * ppm, VIEW_HEIGHT - (y + h) * ppm, w * ppm, h * ppm);
      }
    }
    if (!drag && hover >= 0 && !ids.includes(hover)) mark(rs[hover], false, '#fff');
    for (const i of ids) {
      mark(rs[i], !!ghost, '#45adff');
    }
    if (tool === 'move' && ids.length === 1 && !group) {
      const r = rs[ids[0]];
      const radius = Math.min(Math.max(7, px * 4.6), 0.24 * ppm * Math.max(r[2], r[3]));
      for (const [x, y] of grips(r)) {
        c.beginPath();
        c.arc(x * ppm, VIEW_HEIGHT - y * ppm, radius, 0, Math.PI * 2);
        c.fillStyle = '#f7f7f7';
        c.fill();
        c.strokeStyle = '#101010';
        c.lineWidth = line;
        c.stroke();
      }
    }
    if (ghost || ids.length > 1) {
      const [x, y, w, h] = bounds(ids.map(i => rs[i]));
      if (ids.length > 1) {
        c.setLineDash([4 * px, 4 * px]);
        c.strokeStyle = '#ffffff';
        c.lineWidth = px;
        c.strokeRect(x * ppm - 6, VIEW_HEIGHT - (y + h) * ppm - 6, w * ppm + 12, h * ppm + 12);
        c.setLineDash([]);
      }
      if (!ghost) {
        c.restore();
        return;
      }
      for (const [a, b] of ghost.joints ?? []) {
        c.beginPath();
        c.arc(a * ppm, VIEW_HEIGHT - b * ppm, 4.4 * px, 0, Math.PI * 2);
        c.fillStyle = '#087dd9';
        c.fill();
        c.lineWidth = 1.8 * px;
        c.strokeStyle = '#fff';
        c.stroke();
      }
      const label = ghost.remove ? 'Remove' : ids.length === 1 ? Math.max(w, h).toFixed(2) + ' m' : ids.length + ' walls';
      c.font = '600 ' + Math.round(px * 13) + 'px Manrope, sans-serif';
      const bw = px * 78;
      const bh = px * 23;
      const bx = Math.max(0, Math.min(VIEW_WIDTH - bw, ppm * (x + w / 2) - bw / 2));
      let by = VIEW_HEIGHT - (y + h) * ppm - bh - 5 * px;
      if (by < 0) by = Math.min(VIEW_HEIGHT - bh, VIEW_HEIGHT - y * ppm + 6 * px);
      c.beginPath();
      c.roundRect(bx, by, bw, bh, px * 5);
      c.fillStyle = '#131313f5';
      c.fill();
      c.fillStyle = '#f3f3f3';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(label, bx + bw / 2, by + bh / 2);
    }
    c.restore();
  }
  return {
    useMap,
    open,
    active,
    pointer,
    key,
    paint,
    cancel,
    replaceGrid,
    setValidator,
    // Random placement uses committed walls, never a drag preview.
    wallsFor: key => plans.get(key)?.walls ?? driveMaps[key].walls,
    options: () => ({
      wallEdit: rev,
      walls: walls() === board.walls ? undefined : walls()
    })
  };
}
