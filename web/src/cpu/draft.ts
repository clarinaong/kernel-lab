import type {
  CpuWorkload,
  SchedulingAlgorithm,
  SchedulingValidationError,
} from '../types/generated/inputs';

export type Policy = SchedulingAlgorithm['type'];
export type ProcessDraft = {
  key: string;
  id: string;
  arrivalTime: string;
  cpuBurst: string;
};
export type CpuDraft = {
  processes: ProcessDraft[];
  policy: Policy;
  quantum: string;
  quantums: string;
  boost: string;
  overhead: string;
};
export type FieldErrors = Record<string, string>;

export function initialDraft(): CpuDraft {
  return {
    processes: [
      { key: crypto.randomUUID(), id: 'P1', arrivalTime: '0', cpuBurst: '5' },
      { key: crypto.randomUUID(), id: 'P2', arrivalTime: '1', cpuBurst: '2' },
      { key: crypto.randomUUID(), id: 'P3', arrivalTime: '2', cpuBurst: '1' },
    ],
    policy: 'fcfs',
    quantum: '2',
    quantums: '2, 4, 8',
    boost: '',
    overhead: '0',
  };
}

// Text fields deliberately retain incomplete edits. Only complete decimal digit
// strings become engine inputs; positivity and scheduling rules belong to Rust.
export function parseDraft(
  draft: CpuDraft,
):
  | { input: CpuWorkload; errors?: never }
  | { errors: FieldErrors; input?: never } {
  const errors: FieldErrors = {};
  const numbers = new Map<string, number>();
  function parse(text: string, field: string): void {
    if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(Number(text))) {
      errors[field] = 'Enter a whole number from 0 to 9,007,199,254,740,991.';
    } else {
      numbers.set(field, Number(text));
    }
  }
  draft.processes.forEach((row, index) => {
    parse(row.arrivalTime, `/processes/${index}/arrivalTime`);
    parse(row.cpuBurst, `/processes/${index}/cpuBurst`);
  });
  parse(draft.overhead, '/contextSwitchOverhead');
  const quantums = draft.quantums === '' ? [] : draft.quantums.split(',');
  if (draft.policy === 'roundRobin')
    parse(draft.quantum, '/algorithm/timeQuantum');
  if (draft.policy === 'mlfq') {
    quantums.forEach((text, index) =>
      parse(text.trim(), `/algorithm/timeQuantums/${index}`),
    );
    if (draft.boost !== '')
      parse(draft.boost, '/algorithm/priorityBoostInterval');
  }
  if (Object.keys(errors).length) return { errors };

  // Construct generated engine inputs only after every numeric field has parsed.
  function integer(field: string): number {
    const number = numbers.get(field);
    if (number === undefined) throw new Error('Missing parsed numeric field.');
    return number;
  }
  const processes = draft.processes.map((row, index) => ({
    id: row.id,
    arrivalTime: integer(`/processes/${index}/arrivalTime`),
    cpuBurst: integer(`/processes/${index}/cpuBurst`),
  }));
  const contextSwitchOverhead = integer('/contextSwitchOverhead');
  let algorithm: SchedulingAlgorithm;
  switch (draft.policy) {
    case 'roundRobin':
      algorithm = {
        type: 'roundRobin',
        timeQuantum: integer('/algorithm/timeQuantum'),
      };
      break;
    case 'mlfq':
      algorithm = {
        type: 'mlfq',
        timeQuantums: quantums.map((_, index) =>
          integer(`/algorithm/timeQuantums/${index}`),
        ),
        priorityBoostInterval:
          draft.boost === ''
            ? null
            : integer('/algorithm/priorityBoostInterval'),
      };
      break;
    default:
      algorithm = { type: draft.policy };
  }
  return { input: { processes, algorithm, contextSwitchOverhead } };
}

const messages: Record<SchedulingValidationError['code'], string> = {
  BlankIdentifier: 'Enter a process identifier.',
  DuplicateIdentifier: 'Use a unique process identifier.',
  MustBePositive: 'Enter a whole number greater than zero.',
  ExceedsMaxSafeInteger: 'Use a value at most 9,007,199,254,740,991.',
  EmptyTimeQuantums: 'Enter at least one queue quantum.',
  TotalBurstExceedsMaxSafeInteger:
    'Total CPU burst duration exceeds 9,007,199,254,740,991 ticks.',
};
export function validationFields(
  errors: SchedulingValidationError[],
): FieldErrors {
  const fields: FieldErrors = {};
  for (const error of errors) {
    const previous = fields[error.field];
    fields[error.field] = previous
      ? `${previous} ${messages[error.code]}`
      : messages[error.code];
  }
  return fields;
}
