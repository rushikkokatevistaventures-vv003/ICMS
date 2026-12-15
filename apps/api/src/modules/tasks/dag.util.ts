/**
 * Checks whether adding edge (taskId -> dependsOnTaskId) introduces a cycle in the
 * directed dependency graph.
 */
export function wouldCreateCycle(
  taskId: string,
  dependsOnTaskId: string,
  existingEdges: ReadonlyArray<{ taskId: string; dependsOnTaskId: string }>,
): boolean {
  if (taskId === dependsOnTaskId) {
    return true;
  }

  const adj = new Map<string, string[]>();
  for (const edge of existingEdges) {
    const list = adj.get(edge.taskId) ?? [];
    list.push(edge.dependsOnTaskId);
    adj.set(edge.taskId, list);
  }

  const visited = new Set<string>();
  const queue: string[] = [dependsOnTaskId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === taskId) {
      return true;
    }
    if (visited.has(current)) continue;
    visited.add(current);

    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) {
        queue.push(next);
      }
    }
  }

  return false;
}
