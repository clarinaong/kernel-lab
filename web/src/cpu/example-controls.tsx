import { Disclosure } from '../components/disclosure';
import { useState } from 'react';
import { Button, Select } from '../components/controls';
import { cpuExamples, type CpuExampleId } from './examples';

export function CpuExampleControls({
  loadedExampleId,
  exampleModified,
  loadExample,
}: {
  loadedExampleId?: CpuExampleId;
  exampleModified: boolean;
  loadExample: (id: CpuExampleId) => void;
}) {
  const [selectedId, setSelectedId] = useState<CpuExampleId>(cpuExamples[0].id);
  const selected = cpuExamples.find((example) => example.id === selectedId)!;
  const loaded = cpuExamples.find((example) => example.id === loadedExampleId);
  return (
    <section
      aria-label="CPU educational examples"
      className="example-controls space-y-3"
    >
      <Disclosure title="Examples (optional)">
        <Select
          label="CPU example"
          value={selectedId}
          onChange={(event) => {
            const example = cpuExamples.find(
              (example) => example.id === event.target.value,
            );
            if (example) setSelectedId(example.id);
          }}
          aria-describedby="cpu-example-description"
        >
          {cpuExamples.map((example) => (
            <option key={example.id} value={example.id}>
              {example.label}
            </option>
          ))}
        </Select>
        <Button
          appearance="secondary"
          aria-describedby="cpu-example-replacement"
          onClick={(event) => {
            event.currentTarget.closest('details')?.removeAttribute('open');
            loadExample(selectedId);
          }}
        >
          Apply to inputs
        </Button>

        <p id="cpu-example-description" className="text-label text-secondary">
          {selected.description}
        </p>
        <p id="cpu-example-replacement" className="text-label text-secondary">
          Applies this preset to Simulation inputs and clears previous results.
          You can edit the values, then choose Run simulation.
        </p>
      </Disclosure>
      <p
        role="status"
        aria-label="Example configuration status"
        aria-live="polite"
        aria-atomic="true"
        className={loaded ? 'text-label text-secondary' : 'sr-only'}
      >
        {loaded
          ? `${exampleModified ? 'Modified from example' : 'Loaded example'}: ${loaded.label}.`
          : 'Using the values in Simulation inputs.'}
      </p>
    </section>
  );
}
