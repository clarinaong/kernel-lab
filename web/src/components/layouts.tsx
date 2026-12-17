import { Children } from 'react';
import type { ReactNode } from 'react';

function hasContent(content: ReactNode) {
  return Children.toArray(content).some((child) => child !== '');
}

function Region({
  children,
  scroll = false,
}: {
  children: ReactNode;
  scroll?: boolean;
}) {
  if (!hasContent(children)) return null;
  return (
    <div className={scroll ? 'module-region module-scroll' : 'module-region'}>
      {children}
    </div>
  );
}

export function LearnLayout({
  configuration,
  visualization,
  playback,
  explanation,
  metrics,
}: {
  configuration?: ReactNode;
  visualization?: ReactNode;
  playback?: ReactNode;
  explanation?: ReactNode;
  metrics?: ReactNode;
}) {
  const hasVisualization = hasContent(visualization) || hasContent(playback);
  const hasMain =
    hasVisualization || hasContent(explanation) || hasContent(metrics);
  if (!hasContent(configuration) && !hasMain) return null;
  return (
    <div className="module-layout learn-layout">
      {hasMain && (
        <div className="module-content">
          {hasVisualization && (
            <div className="module-visualization">
              <Region>{playback}</Region>
              <Region scroll>{visualization}</Region>
            </div>
          )}
          <Region>{explanation}</Region>
          <Region>{metrics}</Region>
        </div>
      )}
      {hasContent(configuration) && (
        <div className="module-sidebar">
          <Region>{configuration}</Region>
        </div>
      )}
    </div>
  );
}

export function ExperimentLayout({
  configuration,
  executionControls,
  summary,
  comparisonResults,
}: {
  configuration?: ReactNode;
  executionControls?: ReactNode;
  summary?: ReactNode;
  comparisonResults?: ReactNode;
}) {
  const hasSidebar = hasContent(configuration) || hasContent(executionControls);
  const hasResults = hasContent(summary) || hasContent(comparisonResults);
  if (!hasSidebar && !hasResults) return null;
  return (
    <div className="module-layout experiment-layout">
      {hasSidebar && (
        <div className="module-sidebar">
          <Region>{configuration}</Region>
          <Region>{executionControls}</Region>
        </div>
      )}
      {hasResults && (
        <div className="module-content">
          <Region>{summary}</Region>
          <Region scroll>{comparisonResults}</Region>
        </div>
      )}
    </div>
  );
}
