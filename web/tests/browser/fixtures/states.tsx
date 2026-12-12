import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../../src/components/controls';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../../src/components/states';
import '../../../src/style.css';

const theme =
  new URL(window.location.href).searchParams.get('theme') ?? 'light';
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;

function StateChecks() {
  const [retried, setRetried] = useState(false);
  const [announce, setAnnounce] = useState(false);
  return (
    <main
      style={{
        maxWidth: '32rem',
        padding: '1rem',
        margin: 'auto',
        display: 'grid',
        gap: '1.5rem',
      }}
    >
      <h1>State checks</h1>
      <LoadingState label="Loading results…" />
      <EmptyState
        heading="No matching results"
        description="Try a different search."
        action={<a href="#search">Change search</a>}
      />
      <ErrorState
        heading="Results unavailable"
        message="Please try again."
        onRetry={() => setRetried(true)}
      />
      {retried && <p>Retry requested</p>}
      <Button onClick={() => setAnnounce(true)}>Show new error</Button>
      {announce && (
        <ErrorState
          heading="Search unavailable"
          message="Try searching again later."
          announce
        />
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<StateChecks />);
