export type SweepParameter = 'overhead' | 'quantum' | 'frames';
export type SweepDraft = {
  parameter: SweepParameter;
  start: string;
  end: string;
  step: string;
};
export type SweepPlan = {
  parameter: SweepParameter;
  values: number[];
  policyCount: number;
  jobCount: number;
};
// Bound UI/retained rows and sequential work before allocating a range or jobs.
// These are planning limits, not measured simulation-capacity guarantees.
export const MAX_SWEEP_VALUES = 32;
export const MAX_SWEEP_JOBS = 100;
export const parameters: Record<
  SweepParameter,
  { label: string; unit: string }
> = {
  overhead: { label: 'Context-switch overhead', unit: 'simulated ticks' },
  quantum: { label: 'Round Robin quantum', unit: 'simulated ticks' },
  frames: { label: 'Frame count', unit: 'frames' },
};
export function initialSweep(module: 'cpu' | 'memory'): SweepDraft {
  return module === 'cpu'
    ? { parameter: 'overhead', start: '0', end: '4', step: '1' }
    : { parameter: 'frames', start: '2', end: '5', step: '1' };
}
export function parseSweep(
  draft: SweepDraft,
  policyCount: number,
): { plan?: SweepPlan; fields: Record<string, string>; error?: string } {
  const fields: Record<string, string> = {};
  const parsed: Record<string, bigint> = {};
  for (const key of ['start', 'end', 'step'] as const) {
    const text = draft[key];
    if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(Number(text)))
      fields[key] = 'Enter a whole number from 0 to 9,007,199,254,740,991.';
    else parsed[key] = BigInt(text);
  }
  if (Object.keys(fields).length) return { fields };
  const { start, end, step } = parsed;
  if (step === 0n) fields.step = 'Step must be greater than zero.';
  if (end < start) fields.end = 'End must be greater than or equal to start.';
  if (draft.parameter !== 'overhead' && start === 0n)
    fields.start = 'Quantum and frame count must be greater than zero.';
  if (Object.keys(fields).length) return { fields };
  const count = (end - start) / step + 1n;
  if (count < 2n)
    return { fields, error: 'Use a range that produces at least two values.' };
  if (!Number.isSafeInteger(policyCount) || policyCount < 1 || policyCount > 5)
    return {
      fields,
      error: 'Select at least one supported algorithm for a sweep.',
    };
  if (
    count > BigInt(MAX_SWEEP_VALUES) ||
    count * BigInt(policyCount) > BigInt(MAX_SWEEP_JOBS)
  )
    return {
      fields,
      error: `Sweep limit exceeded. Use at most ${MAX_SWEEP_VALUES} values and ${MAX_SWEEP_JOBS} total jobs; no values or algorithms have been dropped.`,
    };
  // BigInt prevents rounding and overflow in subtraction, division and addition.
  // Only the bounded number of requested values is materialized, without end padding.
  const values: number[] = [];
  for (let index = 0n; index < count; index++)
    values.push(Number(start + index * step));
  return {
    fields,
    plan: {
      parameter: draft.parameter,
      values,
      policyCount,
      jobCount: values.length * policyCount,
    },
  };
}
