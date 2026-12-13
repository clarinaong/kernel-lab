import { useId } from 'react';
import { Button, Input } from '../components/controls';
import type { ProcessDraft, FieldErrors } from './draft';

export function ProcessEditor({
  processes,
  fields,
  onChange,
}: {
  processes: ProcessDraft[];
  fields: FieldErrors;
  onChange: (processes: ProcessDraft[]) => void;
}) {
  const id = useId();
  function process(
    key: string,
    field: keyof Omit<ProcessDraft, 'key'>,
    value: string,
  ) {
    onChange(
      processes.map((row) =>
        row.key === key ? { ...row, [field]: value } : row,
      ),
    );
  }
  return (
    <fieldset
      className="min-w-0 space-y-4"
      aria-describedby={
        fields['/processes'] ? `${id}-process-errors` : undefined
      }
    >
      <legend className="mb-3 font-semibold">Processes</legend>
      <p className="text-label text-secondary">
        Arrival and CPU burst durations use simulated ticks.
      </p>
      {fields['/processes'] && (
        <p id={`${id}-process-errors`} role="alert" className="field-error">
          {fields['/processes']}
        </p>
      )}
      {processes.map((row, index) => (
        <fieldset
          key={row.key}
          className="min-w-0 space-y-3 border-t border-border pt-4"
        >
          <legend className="px-1 text-label font-semibold">
            Process {index + 1}
          </legend>
          <Input
            label="Identifier"
            value={row.id}
            error={fields[`/processes/${index}/id`]}
            onChange={(event) => process(row.key, 'id', event.target.value)}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Arrival time"
              inputMode="numeric"
              value={row.arrivalTime}
              error={fields[`/processes/${index}/arrivalTime`]}
              onChange={(event) =>
                process(row.key, 'arrivalTime', event.target.value)
              }
            />
            <Input
              label="CPU burst"
              inputMode="numeric"
              value={row.cpuBurst}
              error={fields[`/processes/${index}/cpuBurst`]}
              onChange={(event) =>
                process(row.key, 'cpuBurst', event.target.value)
              }
            />
          </div>
          <Button
            appearance="secondary"
            aria-label={`Remove process ${index + 1}`}
            onClick={() =>
              onChange(processes.filter((item) => item.key !== row.key))
            }
          >
            Remove process
          </Button>
        </fieldset>
      ))}
      <Button
        appearance="secondary"
        onClick={() =>
          onChange([
            ...processes,
            {
              key: crypto.randomUUID(),
              id: '',
              arrivalTime: '0',
              cpuBurst: '1',
            },
          ])
        }
      >
        Add process
      </Button>
    </fieldset>
  );
}
