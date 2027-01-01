// Price complete alternatives in seconds without slowing the vehicle.
// Give short maneuvers the ordinary time cost. For longer backups, use
// the user's own forward/reverse pace difference as a soft preference.
import { SEARCH } from '../settings.js';
import { signCost } from '../steering/curve.js';

export function routeScore(state, time, reverse) {
  const used = state.trip?.legReverse ?? 0;
  const remaining = Math.max(0, SEARCH.reverseAllowance - used);
  const excess = Math.max(0, reverse - remaining);
  const difference = Math.max(0, signCost(-1, state) - signCost(1, state));
  return time + excess * difference;
}
