// Disjoint sets for maze carving. An opening that joins two previously
// separate regions is mandatory. An opening within a region adds a loop.
export class CellComponents {
  constructor(count) {
    this.parent = Int32Array.from({ length: count }, (_, index) => index);
  }

  root(cell) {
    const { parent } = this;
    while (parent[cell] !== cell) {
      parent[cell] = parent[parent[cell]];
      cell = parent[cell];
    }
    return cell;
  }

  join(first, second) {
    const a = this.root(first);
    const b = this.root(second);
    if (a === b) return false;
    this.parent[a] = b;
    return true;
  }
}
