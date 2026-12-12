import type { ReactNode } from 'react';
import { Button } from './controls';

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

type StateHeading = {
  heading: string;
  headingLevel?: HeadingLevel;
};

export function LoadingState({ label }: { label: string }) {
  return (
    <p
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="max-w-prose text-secondary"
    >
      {label}
    </p>
  );
}

export function EmptyState({
  heading,
  description,
  headingLevel = 2,
  action,
}: StateHeading & { description: string; action?: ReactNode }) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className="max-w-prose space-y-3">
      <Heading className="text-body font-semibold">{heading}</Heading>
      <p className="text-secondary">{description}</p>
      {action && <div>{action}</div>}
    </div>
  );
}

export function ErrorState({
  heading,
  message,
  headingLevel = 2,
  onRetry,
  retryLabel = 'Try again',
  announce = false,
}: StateHeading & {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  announce?: boolean;
}) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div
      role={announce ? 'alert' : undefined}
      className="max-w-prose space-y-3"
    >
      <Heading className="text-body font-semibold text-error">
        {heading}
      </Heading>
      <p className="text-secondary">{message}</p>
      {onRetry && (
        <Button appearance="secondary" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
