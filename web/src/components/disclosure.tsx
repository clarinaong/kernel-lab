import { useEffect, useRef, type ReactNode } from 'react';

/** Keep optional controls mounted, and reveal validation failures for correction. */
export function Disclosure({
  title,
  attention = false,
  children,
}: {
  title: string;
  /** Pass the error object to reveal each failed submission, including repeats. */
  attention?: boolean | object;
  children: ReactNode;
}) {
  const element = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (attention && element.current) element.current.open = true;
  }, [attention]);
  return (
    <details ref={element} className="progressive-disclosure">
      <summary>{title}</summary>
      <div className="disclosure-body space-y-4">{children}</div>
    </details>
  );
}
