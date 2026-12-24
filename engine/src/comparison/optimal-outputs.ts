/**
 * Distinct outputs at each source position across all minimum-cost alignments.
 * Emit tokens in target-position order, followed by null if deletion is possible.
 */
export function optimalOutputs(source: string[], target: string[]): (string | null)[][] {
  const m = source.length, n = target.length;
  if (m > 96 || n > 96) throw new RangeError('Form exceeds the alignment unit bound');
  const width = n + 1;
  // Each cell stores the unit edit distance between the remaining suffixes.
  const cost = new Uint16Array((m + 1) * width);
  for (let i = 0; i <= m; i++) cost[i * width + n] = m - i;
  for (let j = 0; j <= n; j++) cost[m * width + j] = n - j;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      const k = i * width + j;
      cost[k] = Math.min(cost[k + width + 1] + Number(source[i] !== target[j]),
        cost[k + width] + 1, cost[k + 1] + 1);
    }
  }

  // Propagate only through optimal edges reachable from the start. An
  // insertion can expose a later match without consuming this source token.
  const reachable = new Uint8Array(cost.length);
  reachable[0] = 1;
  return source.map((unit, i) => {
    const outputs = new Set<string | null>();
    let deleted = false;
    for (let j = 0; j <= n; j++) {
      const k = i * width + j;
      if (!reachable[k]) continue;
      if (j < n && cost[k] === cost[k + width + 1] + Number(unit !== target[j])) {
        reachable[k + width + 1] = 1;
        outputs.add(target[j]);
      }
      if (cost[k] === cost[k + width] + 1) {
        reachable[k + width] = 1;
        deleted = true;
      }
      if (j < n && cost[k] === cost[k + 1] + 1) reachable[k + 1] = 1;
    }
    if (deleted) outputs.add(null);
    return [...outputs];
  });
}
