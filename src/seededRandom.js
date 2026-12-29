// A separate stream for each stock layout and each simulation. The order of
// draws is part of a seeded replay, including draws for rejected samples.
export function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
