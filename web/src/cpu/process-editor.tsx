import { useId, useLayoutEffect, useRef } from 'react';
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
  const editor = useRef<HTMLFieldSetElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (focusRow.current === null) return;
    const rows =
      editor.current?.querySelectorAll<HTMLFieldSetElement>(
        '[data-process-key]',
      );
    const target = [...(rows ?? [])].find(
      (row) => row.dataset.processKey === focusRow.current,
    );
    (target?.querySelector('input') ?? add.current)?.focus();
    focusRow.current = null;
  }, [processes]);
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
      ref={editor}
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
          data-process-key={row.key}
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
            onClick={() => {
              focusRow.current =
                processes[index + 1]?.key ?? processes[index - 1]?.key ?? '';
              onChange(processes.filter((item) => item.key !== row.key));
            }}
          >
            Remove process
          </Button>
        </fieldset>
      ))}
      <Button
        appearance="secondary"
        ref={add}
        onClick={() => {
          const key = crypto.randomUUID();
          focusRow.current = key;
          onChange([
            ...processes,
            {
              key,
              id: '',
              arrivalTime: '0',
              cpuBurst: '1',
            },
          ]);
        }}
      >
        Add process
      </Button>
    </fieldset>
  );
}
