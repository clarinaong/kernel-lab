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
      <h3 className="font-semibold">Educational examples</h3>
      <p className="text-label text-secondary">
        These are synthetic page-reference simulations. Reference order
        represents page accesses, not elapsed time.
      </p>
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
      <p id="memory-example-description" className="text-label text-secondary">
        {selected.description}
      </p>
      <p className="text-label text-secondary">
        <span className="font-semibold">What to observe: </span>
        {selected.observation}
      </p>
      <p id="memory-example-replacement" className="text-label text-secondary">
        Loading replaces current inputs and clears results. Edit any loaded
        value, then press Run simulation when ready.
      </p>
      <Button
        appearance="secondary"
        aria-describedby="memory-example-replacement"
        onClick={() => loadExample(selectedId)}
      >
        Load example
      </Button>
      <p
        role="status"
        aria-label="Example configuration status"
        aria-live="polite"
        aria-atomic="true"
        className="text-label text-secondary"
      >
        {loaded
          ? `${exampleModified ? 'Modified from example' : 'Loaded example'}: ${loaded.label}.`
          : 'Manual configuration.'}
      </p>
    </section>
  );
}
