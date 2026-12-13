import { Input, Select } from '../components/controls';
import {
  MAX_SWEEP_JOBS,
  MAX_SWEEP_VALUES,
  parameters,
  parseSweep,
} from './sweep';
import type { SweepDraft } from './sweep';
export function SweepControls({
  module,
  draft,
  selectedCount,
  edit,
}: {
  module: 'cpu' | 'memory';
  draft: SweepDraft;
  selectedCount: number;
  edit: (draft: SweepDraft) => void;
}) {
  const parsed = parseSweep(
    draft,
    draft.parameter === 'quantum' ? 1 : selectedCount,
  );
  return (
    <fieldset className="min-w-0 space-y-4">
      <legend className="font-semibold">Parameter sweep</legend>
      <Select
        label="Sweep parameter"
        value={draft.parameter}
        onChange={(event) => {
          const parameter = event.target.value;
          if (
            (module === 'cpu' &&
              (parameter === 'overhead' || parameter === 'quantum')) ||
            (module === 'memory' && parameter === 'frames')
          )
            edit({ ...draft, parameter });
        }}
      >
        {module === 'cpu' ? (
          <>
            <option value="overhead">Context-switch overhead</option>
            <option value="quantum">Round Robin quantum</option>
          </>
        ) : (
          <option value="frames">Frame count</option>
        )}
      </Select>
      <p className="text-label text-secondary">
        Values use {parameters[draft.parameter].unit}. Include start, then add
        step while the value is at most end. End is included only when the step
        lands on it.
      </p>
      {(['start', 'end', 'step'] as const).map((key) => (
        <Input
          key={key}
          label={`Sweep ${key}`}
          inputMode="numeric"
          value={draft[key]}
          error={parsed.fields[key]}
          onChange={(event) => edit({ ...draft, [key]: event.target.value })}
        />
      ))}
      <p className="text-label text-secondary">
        Sweep limit: {MAX_SWEEP_VALUES} values and {MAX_SWEEP_JOBS} total jobs.
        Existing per-job work and output limits still apply.
      </p>
      {draft.parameter === 'quantum' && (
        <p>
          Quantum sweeps run Round Robin only. Other policy selections are
          retained for overhead sweeps and single comparisons.
        </p>
      )}
      {parsed.plan ? (
        <div aria-label="Sweep preview">
          <p>
            Values ({parsed.plan.values.length}):{' '}
            {parsed.plan.values.join(', ')}
          </p>
          <p>
            Total jobs: {parsed.plan.jobCount} ({parsed.plan.values.length}{' '}
            values × {parsed.plan.policyCount}{' '}
            {parsed.plan.policyCount === 1 ? 'algorithm' : 'algorithms'}).
          </p>
        </div>
      ) : (
        parsed.error && <p className="field-error">{parsed.error}</p>
      )}
    </fieldset>
  );
}
