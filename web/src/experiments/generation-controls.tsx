import { Disclosure } from '../components/disclosure';
import { Button, Input, Select, Textarea } from '../components/controls';
import type {
  CpuGeneratorDraft,
  MemoryGeneratorDraft,
  Fields,
  Materialized,
} from './generation';
import { presets } from './generation';
import { GeneratedPreview } from './generated-preview';

type Common = {
  fields: Fields;
  error?: string;
  busy: boolean;
  generate: () => void;
  materialized?: Materialized;
};
type Props = Common &
  (
    | {
        module: 'cpu';
        draft: CpuGeneratorDraft;
        edit: (draft: CpuGeneratorDraft) => void;
      }
    | {
        module: 'memory';
        draft: MemoryGeneratorDraft;
        edit: (draft: MemoryGeneratorDraft) => void;
      }
  );
export function GenerationControls(props: Props) {
  const { draft, fields } = props;
  function field(key: string, label: string, helpText?: string) {
    return (
      <Input
        key={key}
        label={label}
        inputMode="numeric"
        helpText={helpText}
        value={(draft as Record<string, string>)[key]}
        error={fields[`/${key}`]}
        onChange={(event) => {
          if (props.module === 'cpu')
            props.edit({ ...props.draft, [key]: event.target.value });
          else props.edit({ ...props.draft, [key]: event.target.value });
        }}
      />
    );
  }
  return (
    <fieldset className="min-w-0 space-y-4">
      <legend className="font-semibold">Workload generation</legend>
      {props.module === 'cpu' ? (
        <>
          <Select
            label="CPU workload"
            value={props.draft.kind}
            onChange={(event) => {
              const kind = event.target.value;
              if (
                kind === 'uniform' ||
                presets.some((preset) => preset.value === kind)
              )
                props.edit({
                  ...props.draft,
                  kind: kind as CpuGeneratorDraft['kind'],
                });
            }}
          >
            <option value="uniform">Configurable uniform</option>
            {presets.map((preset) => (
              <option key={preset.value} value={preset.value}>
                {preset.label}
              </option>
            ))}
          </Select>
          {field('processCount', 'Process count')}
          <Disclosure
            title="Advanced generator settings"
            attention={
              Object.keys(fields).some(
                (key) => !['/processCount'].includes(key),
              )
                ? fields
                : false
            }
          >
            {field('seed', 'Seed')}
            {draft.kind === 'uniform' && (
              <>
                {field(
                  'maxArrivalTime',
                  'Maximum arrival time',
                  'Arrivals range from 0 to this inclusive bound, in simulated ticks.',
                )}
                {field(
                  'minCpuBurst',
                  'Minimum CPU burst',
                  'Inclusive bound in simulated ticks.',
                )}
                {field(
                  'maxCpuBurst',
                  'Maximum CPU burst',
                  'Inclusive bound in simulated ticks.',
                )}
              </>
            )}
          </Disclosure>
          <p className="text-label text-secondary">
            Synthetic CPU-only processes. Mixed burst lengths refers to CPU
            bursts; no I/O is modeled.
          </p>
        </>
      ) : (
        <>
          <Select
            label="Memory pattern"
            value={props.draft.kind}
            onChange={(event) => {
              const kind = event.target.value;
              if (
                kind === 'uniform' ||
                kind === 'sequential' ||
                kind === 'repeated' ||
                kind === 'localityHeavy'
              )
                props.edit({ ...props.draft, kind });
            }}
          >
            <option value="uniform">Uniform</option>
            <option value="sequential">Sequential</option>
            <option value="repeated">Repeated</option>
            <option value="localityHeavy">Locality-heavy</option>
          </Select>
          {field('referenceCount', 'Reference count')}
          {draft.kind !== 'repeated' && field('pageCount', 'Page count')}
          {draft.kind === 'sequential' &&
            field('startingPage', 'Starting page')}
          {draft.kind === 'repeated' && (
            <Textarea
              label="Repeated pattern"
              rows={3}
              value={props.draft.pattern}
              error={fields['/pattern']}
              helpText="Comma- or whitespace-separated pages, preserved in order including duplicates."
              onChange={(event) => {
                if (props.module === 'memory')
                  props.edit({ ...props.draft, pattern: event.target.value });
              }}
            />
          )}
          {(draft.kind === 'uniform' || draft.kind === 'localityHeavy') && (
            <Disclosure
              title="Advanced generator settings"
              attention={
                Object.keys(fields).some(
                  (key) =>
                    !['/referenceCount', '/pageCount', '/pattern'].includes(
                      key,
                    ),
                )
                  ? fields
                  : false
              }
            >
              {field('seed', 'Seed')}
              {draft.kind === 'localityHeavy' && (
                <>
                  {field('workingSetSize', 'Working-set size')}
                  {field(
                    'phaseLength',
                    'Phase length',
                    'References per working-set phase.',
                  )}
                  {field(
                    'hotAccessPercentage',
                    'Hot-access percentage',
                    '0–100. Probability of choosing the hot-access branch, not the measured proportion in the working set.',
                  )}
                </>
              )}
            </Disclosure>
          )}
        </>
      )}
      <p className="text-label text-secondary">
        Generation allocation limit:{' '}
        {props.module === 'cpu' ? '10,000 processes' : '100,000 references'}.
        This is not a measured browser simulation capacity; comparisons retain
        their execution limits.
      </p>
      <Button
        appearance="secondary"
        disabled={props.busy}
        onClick={props.generate}
      >
        Generate workload
      </Button>
      {props.error && (
        <p role="alert" className="field-error">
          {props.error}
        </p>
      )}
      {props.materialized ? (
        <GeneratedPreview value={props.materialized} />
      ) : (
        <p>
          Generate a workload before comparing. Changes to generation settings
          require regeneration.
        </p>
      )}
    </fieldset>
  );
}
