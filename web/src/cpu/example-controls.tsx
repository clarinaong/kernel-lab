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
      <h3 className="font-semibold">Educational examples</h3>
      <p className="text-label text-secondary">
        These are synthetic CPU-only simulations. Each process has one CPU
        burst; I/O and interactive blocking are not modeled.
      </p>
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
      <p id="cpu-example-description" className="text-label text-secondary">
        {selected.description}
      </p>
      <p id="cpu-example-replacement" className="text-label text-secondary">
        Loading replaces current inputs and clears results. Edit any loaded
        value, then press Run simulation when ready.
      </p>
      <Button
        appearance="secondary"
        aria-describedby="cpu-example-replacement"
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
