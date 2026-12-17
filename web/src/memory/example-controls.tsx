import { Disclosure } from '../components/disclosure';
import { useState } from 'react';
import { Button, Select } from '../components/controls';
import { memoryExamples, type MemoryExampleId } from './examples';

export function MemoryExampleControls({
  loadedExampleId,
  exampleModified,
  loadExample,
}: {
  loadedExampleId?: MemoryExampleId;
  exampleModified: boolean;
  loadExample: (id: MemoryExampleId) => void;
}) {
  const [selectedId, setSelectedId] = useState<MemoryExampleId>(
    memoryExamples[0].id,
  );
  const selected = memoryExamples.find((example) => example.id === selectedId)!;
  const loaded = memoryExamples.find(
    (example) => example.id === loadedExampleId,
  );
  return (
    <section
      aria-label="Page replacement educational examples"
      className="example-controls space-y-3"
    >
      <Disclosure title="Examples (optional)">
        <Select
          label="Page replacement example"
          value={selectedId}
          onChange={(event) => {
            const example = memoryExamples.find(
              (example) => example.id === event.target.value,
            );
            if (example) setSelectedId(example.id);
          }}
          aria-describedby="memory-example-description"
        >
          {memoryExamples.map((example) => (
            <option key={example.id} value={example.id}>
              {example.label}
            </option>
          ))}
        </Select>
        <Button
          appearance="secondary"
          aria-describedby="memory-example-replacement"
          onClick={(event) => {
            event.currentTarget.closest('details')?.removeAttribute('open');
            loadExample(selectedId);
          }}
        >
          Apply to inputs
        </Button>

        <p
          id="memory-example-description"
          className="text-label text-secondary"
        >
          {selected.description}
        </p>
        <p className="text-label text-secondary">
          <span className="font-semibold">What to observe: </span>
          {selected.observation}
        </p>
        <p
          id="memory-example-replacement"
          className="text-label text-secondary"
        >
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
