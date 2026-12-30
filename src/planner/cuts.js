// A stroke temporarily excludes crossing edges in both trees. Detached
// branches stay in the pool for repair once a safe bridge becomes available.

import { cutGeometry } from '../cutGeometry.js';
import { driveIndex } from '../driveIndex.js';
import { driveRepair } from '../driveRepair.js';
import { INTERACTION } from '../settings.js';
import { detachBranch } from './topology.js';
import { queueGoalChecks } from './treeLifecycle.js';

export function cutTree(tree, lines) {
  if (!lines.length) return;
  const stroke = edge => {
    for (const line of lines) {
      const hit = cutGeometry.hit(edge, line, line.radius);
      if (hit) return hit;
    }
  };
  tree.cuts.push(...lines);
  driveRepair.focus(tree, lines);
  // The incumbent may contain immutable edges already retired from the pool.
  // Test its actual geometry, including the final connection to the goal.
  const broken = tree.best?.edges.some(edge => stroke(edge));
  if (broken) {
    driveRepair.aroundCut(tree, tree.best.edges);
    tree.best = null;
    tree.solutions = 0;
    tree.pathStart = tree.t;
  }
  tree.queryVersion++;
  for (const id of tree.finishIds) {
    const node = tree.nodes[id];
    if (stroke(node.finish)) {
      node.finish = null;
      tree.finishIds.delete(id);
    }
  }
  for (const id of driveIndex.crossings(tree, lines)) {
    const node = tree.nodes[id];
    const hit = stroke(tree.edges[node.id]);
    if (hit) {
      tree.sparks.push({
        ...hit,
        t: tree.t
      });
      tree.severed++;
      detachBranch(tree, node);
    }
  }
  if (tree.sparks.length > 115) tree.sparks.splice(0, tree.sparks.length - 115);
  tree.protect = tree.t + 2;
  tree.retry = true;
  if (broken) queueGoalChecks(tree);
}

export function expireCuts(tree) {
  const old = tree.t - INTERACTION.cutLifetime;
  while (tree.cuts.length && tree.cuts[0].t <= old) {
    tree.cuts.shift();
  }
  while (tree.sparks.length && tree.sparks[0].t < tree.t - 0.5) {
    tree.sparks.shift();
  }
  if (!tree.cuts.length && tree.retry) {
    tree.retry = false;
    // The last cut may have excluded the preferred turnaround.
    if (tree.guide) tree.guide.attempt = undefined;
    queueGoalChecks(tree);
  }
}
