import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Button,
  Input,
  Select,
  Textarea,
} from '../../../src/components/controls';
import '../../../src/style.css';

const theme =
  new URL(window.location.href).searchParams.get('theme') ?? 'light';
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;

function ControlsCheck() {
  const [error, setError] = useState<string>();
  const [submitted, setSubmitted] = useState(false);
  return (
    <main style={{ maxWidth: '32rem', padding: '1rem', margin: 'auto' }}>
      <h1>Control checks</h1>
      <form
        style={{ display: 'grid', gap: '1rem' }}
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(true);
        }}
      >
        <Input label="Name" required autoComplete="off" />
        <Input
          label="Amount"
          type="number"
          min={1}
          max={10}
          step={0.5}
          helpText="Enter an amount."
          error={error}
        />
        <Select label="Choice" defaultValue="a">
          <option value="a">Alpha</option>
          <option value="b">Beta</option>
        </Select>
        <Textarea label="Notes" rows={2} />
        <Input label="Unavailable input" disabled defaultValue="Unavailable" />
        <Select label="Unavailable select" disabled>
          <option>Unavailable</option>
        </Select>
        <Textarea
          label="Unavailable textarea"
          disabled
          defaultValue="Unavailable"
          rows={2}
        />
        <Button disabled>Unavailable button</Button>
        <Button
          appearance="secondary"
          onClick={() => setError(error ? undefined : 'Check this amount.')}
        >
          {error ? 'Clear error' : 'Show error'}
        </Button>
        <Button type="submit">Submit</Button>
        {submitted && <p>Submitted</p>}
      </form>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<ControlsCheck />);
