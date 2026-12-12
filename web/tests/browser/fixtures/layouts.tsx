import { createRoot } from 'react-dom/client';
import { ExperimentLayout, LearnLayout } from '../../../src/components/layouts';
import '../../../src/style.css';

const params = new URL(window.location.href).searchParams;
const theme = params.get('theme') ?? 'light';
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;

function Content({ name }: { name: string }) {
  return (
    <div>
      <h2>{name}</h2>
      <a href={`#${name}`} aria-label={`${name} action`}>
        {name === 'Configuration'
          ? `Configuration label ${'LongLabel'.repeat(12)}`
          : `${name} action`}
      </a>
      {name === 'Configuration' && (
        <p className="text-error">
          Validation message wrapping check: {'LongMessage'.repeat(12)}
        </p>
      )}
    </div>
  );
}

function WideVisualization() {
  return (
    <figure aria-label="Wide visualization" style={{ width: '1400px' }}>
      <figcaption>Wide visualization content for scrolling checks</figcaption>
      <div style={{ textAlign: 'right' }}>
        <a href="#visualization" aria-label="Visualization action">
          Visualization action
        </a>
      </div>
    </figure>
  );
}

function WideTable() {
  return (
    <table style={{ width: '1400px', tableLayout: 'fixed' }}>
      <caption>Comparison results</caption>
      <thead>
        <tr>
          {[1, 2, 3, 4, 5, 6].map((column) => (
            <th key={column}>Column {column}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          {[1, 2, 3, 4, 5, 6].map((column) => (
            <td key={column}>
              {column === 6 ? (
                <a href="#comparison" aria-label="Comparison action">
                  Comparison action
                </a>
              ) : (
                'Cell content'
              )}
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

createRoot(document.getElementById('root')!).render(
  <main style={{ maxWidth: '72rem', padding: '1.5rem', margin: 'auto' }}>
    <h1>Layout checks</h1>
    {params.get('layout') === 'learn' ? (
      <LearnLayout
        configuration={<Content name="Configuration" />}
        visualization={<WideVisualization />}
        playback={<Content name="Playback" />}
        explanation={<Content name="Explanation" />}
        metrics={<Content name="Metrics" />}
      />
    ) : (
      <ExperimentLayout
        configuration={<Content name="Configuration" />}
        executionControls={<Content name="Execution" />}
        summary={<Content name="Summary" />}
        comparisonResults={<WideTable />}
      />
    )}
  </main>,
);
