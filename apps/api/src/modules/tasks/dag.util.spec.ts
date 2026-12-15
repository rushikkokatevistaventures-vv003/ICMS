import { wouldCreateCycle } from './dag.util';

describe('Task Dependency DAG Cycle Detection', () => {
  it('rejects self-dependency', () => {
    expect(wouldCreateCycle('t1', 't1', [])).toBe(true);
  });

  it('rejects direct 2-node and transitive 3-node cycles', () => {
    const edges = [
      { taskId: 't2', dependsOnTaskId: 't1' },
      { taskId: 't3', dependsOnTaskId: 't2' },
    ];

    // t1 -> t2 would close 2-node loop
    expect(wouldCreateCycle('t1', 't2', edges)).toBe(true);
    // t1 -> t3 would close 3-node loop (t1 -> t3 -> t2 -> t1)
    expect(wouldCreateCycle('t1', 't3', edges)).toBe(true);
    // t4 -> t3 is acyclic
    expect(wouldCreateCycle('t4', 't3', edges)).toBe(false);
  });
});
