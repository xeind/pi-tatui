// How many subagents of this session work now, for views outside the subagent tree (the
// /tatui-session header). subagent-tree.ts sets the count when it registers; until then it is 0.
// A module of its own, so the chat animations read it without loading the tree.
let count: () => number = () => 0;

export function workingAgents(): number {
  return count();
}

export function countWorkingAgents(source: () => number): void {
  count = source;
}
