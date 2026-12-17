import { fireEvent } from '@testing-library/react';

// Detailed-result assertions first exercise the same disclosure as a user.
export function reveal<T extends HTMLElement>(element: T): T {
  const ancestors: HTMLDetailsElement[] = [];
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  )
    if (parent instanceof HTMLDetailsElement) ancestors.unshift(parent);
  for (const details of ancestors)
    if (!details.open) fireEvent.click(details.querySelector('summary')!);
  return element;
}
