import type {
  MemoryAlgorithm,
  MemoryValidationError,
  MemoryWorkload,
} from '../types/generated/inputs';

export const policies: { value: MemoryAlgorithm['type']; label: string }[] = [
  { value: 'fifo', label: 'FIFO' },
  { value: 'lru', label: 'LRU' },
  { value: 'optimal', label: 'Optimal' },
  { value: 'clock', label: 'Clock' },
];
// The fixed WASM browser work budget permits at most this many references.
// Optimal preprocessing and Clock scanning can exhaust that budget sooner.
export const MAX_REFERENCES = 100_000;
export type MemoryDraft = {
  policy: MemoryAlgorithm['type'];
  frames: string;
  references: string;
};
export type FieldErrors = Record<string, string>;
export function initialDraft(): MemoryDraft {
  return { policy: 'fifo', frames: '3', references: '1, 2, 3, 1, 4, 2, 5' };
}
function integer(text: string): number | undefined {
  if (!/^[0-9]+$/.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : undefined;
}
const numericError = 'Enter whole numbers from 0 to 9,007,199,254,740,991.';
export function parseDraft(
  draft: MemoryDraft,
):
  | { input: MemoryWorkload; errors?: never }
  | { errors: FieldErrors; input?: never } {
  const errors: FieldErrors = {};
  const frameCount = integer(draft.frames.trim());
  if (frameCount === undefined) errors['/frameCount'] = numericError;
  const references: number[] = [];
  let commaPending = false;
  // Iterate tokens lazily: never split a potentially oversized string into an
  // array, and check the cap before appending each reference. Raw text is retained.
  for (const match of draft.references.matchAll(/[^\s,]+|,/g)) {
    if (match[0] === ',') {
      if (references.length === 0 || commaPending) {
        errors['/references'] =
          'Enter a page between commas. Remove leading, trailing, or repeated commas.';
        break;
      }
      commaPending = true;
    } else {
      if (references.length === MAX_REFERENCES) {
        errors['/references'] =
          `Use at most ${MAX_REFERENCES.toLocaleString('en-US')} references. The input has not been truncated.`;
        break;
      }
      const page = integer(match[0]);
      if (page === undefined) {
        errors['/references'] =
          `Reference ${references.length + 1}: ${numericError}`;
        break;
      }
      references.push(page);
      commaPending = false;
    }
  }
  if (commaPending && !errors['/references'])
    errors['/references'] = 'Enter a page after the final comma or remove it.';
  if (Object.keys(errors).length || frameCount === undefined) return { errors };
  return {
    input: { algorithm: { type: draft.policy }, frameCount, references },
  };
}
export function validationFields(errors: MemoryValidationError[]): FieldErrors {
  const fields: FieldErrors = {};
  for (const error of errors) {
    const reference = /^\/references\/(\d+)$/.exec(error.field);
    const field = reference ? '/references' : error.field;
    const message =
      error.code === 'MustBePositive'
        ? 'Enter a frame count greater than zero.'
        : 'Use a value at most 9,007,199,254,740,991.';
    const text = reference
      ? `Reference ${Number(reference[1]) + 1}: ${message}`
      : message;
    fields[field] = fields[field] ? `${fields[field]} ${text}` : text;
  }
  return fields;
}
