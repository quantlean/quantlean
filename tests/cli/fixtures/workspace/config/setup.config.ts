// side-effect only: runs once before the strategy
const g = globalThis as any;
g.__qcSetupRuns = (g.__qcSetupRuns ?? 0) + 1;
