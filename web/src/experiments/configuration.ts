import type { createExperimentStore } from './store';
import type { SavedRecord } from '../saved/records';

type State = ReturnType<ReturnType<typeof createExperimentStore>['getState']>;
export function captureConfiguration(
  state: State,
): SavedRecord['configuration'] {
  const config = state[state.module];
  return structuredClone({
    selected: config.selected,
    sweep: config.sweep,
    generator: config.generator,
    settings: {
      quantum: state.cpu.draft.quantum,
      quantums: state.cpu.draft.quantums,
      boost: state.cpu.draft.boost,
      overhead: state.cpu.draft.overhead,
      frames: state.memory.draft.frames,
    },
  });
}

export function describeInputErrors(fields: Record<string, string>): string {
  const labels: Record<string, string> = {
    '/contextSwitchOverhead': 'Context-switch overhead',
    '/algorithm/timeQuantum': 'Time quantum',
    '/algorithm/priorityBoostInterval': 'Priority-boost interval',
    '/algorithm/timeQuantums': 'Queue quantums',
    '/frameCount': 'Number of page frames',
    '/references': 'Reference string',
    '/processes': 'Processes',
    id: 'identifier',
    arrivalTime: 'arrival time',
    cpuBurst: 'CPU burst',
  };
  return Object.entries(fields)
    .map(([field, message]) => {
      const process = /^\/processes\/(\d+)\/(\w+)$/.exec(field);
      const queue = /^\/algorithm\/timeQuantums\/(\d+)$/.exec(field);
      const reference = /^\/references\/(\d+)$/.exec(field);
      const label = process
        ? `Process ${Number(process[1]) + 1} ${labels[process[2]] ?? process[2]}`
        : queue
          ? `Queue ${Number(queue[1]) + 1} quantum`
          : reference
            ? `Reference ${Number(reference[1]) + 1}`
            : (labels[field] ?? field);
      return `${label}: ${message}`;
    })
    .join(' ');
}
