// Frame costs for the checks that hold a limit on them. Another program on the machine can only make
// a frame look slower, so a limit holds when one round meets it; a real slowdown fails every round.

/** The most rounds a check takes before a cost over its limit counts as a failure. */
export const COST_ROUNDS = 15;

export const p95 = (costs: readonly number[]): number => [...costs].sort((a, b) => a - b)[Math.ceil(costs.length * 0.95) - 1];

/** The lowest cost `round` returns, measured until one is under `limit` or COST_ROUNDS have run. */
export function lowestCost(limit: number, round: () => number): number {
  let lowest = Infinity;
  for (let i = 0; i < COST_ROUNDS && lowest >= limit; i++) lowest = Math.min(lowest, round());
  return lowest;
}
